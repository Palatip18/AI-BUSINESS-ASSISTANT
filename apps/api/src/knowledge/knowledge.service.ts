import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
  EmbeddingRejectedError,
  maxTokensFor,
  toVectorLiteral,
} from "../ai/embedding.js";
import type { StoreActor } from "../auth/actor.js";
import {
  markIndeterminate,
  release,
  reserveForCall as reserve,
  settle,
} from "../billing/credit-engine.js";
import { audit } from "../common/audit.js";
import { lockStoreActor } from "../common/authority.js";
import { PrismaService, type TenantTx } from "../database/prisma.service.js";
import { MetricsService } from "../metrics/metrics.service.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../storage/object-storage.js";
import { chunkText } from "./chunker.js";
import { extractKnowledgeText, KnowledgeExtractionError } from "./extract.js";

/**
 * Knowledge base (FR-04.08–11, FR-04.13).
 * Item lifecycle per family: DRAFT → APPROVED (current) → SUPERSEDED by a newer approved version, or ARCHIVED.
 * Index lifecycle per item: PENDING → INDEXING → INDEXED | FAILED (retryable). A new index generation is written
 * beside the old one and published only when complete, so readers never see a half-built index.
 * Retrieval filters by store, approved, current, unarchived, effective, indexed, published generation and the
 * configured embedding model and dimension BEFORE ranking (exact scoped ranking; no ANN index yet).
 */
export const KINDS = [
  "POLICY",
  "FAQ",
  "PRODUCT_INFO",
  "SHIPPING",
  "PAYMENT",
  "OTHER",
  "DOCUMENT",
] as const;
export type KnowledgeKind = (typeof KINDS)[number];

/** Relevance floor per embedding model, validated on the test set in knowledge.db-spec.ts (MOCK only). */
const MIN_SIMILARITY: Record<string, number> = {
  "mock-hash-embedding-v1": 0.2,
  // NOT VALIDATED: no live key yet. Must be re-measured on the Thai test set before go-live.
  "text-embedding-3-small": 0.3,
};
export const MAX_TOP_K = 8;
const EMBED_BATCH = 64;

export interface RetrievedChunk {
  chunkId: string;
  itemId: string;
  familyId: string;
  version: number;
  title: string;
  content: string;
  similarity: number;
}

const itemSelect = {
  id: true,
  familyId: true,
  version: true,
  kind: true,
  title: true,
  body: true,
  status: true,
  indexStatus: true,
  isCurrent: true,
  effectiveFrom: true,
  effectiveTo: true,
  approvedAt: true,
  archivedAt: true,
  publishedIndexGeneration: true,
  documentId: true,
} as const;

function checkWindow(from: Date | null, to: Date | null) {
  if (from && to && to <= from)
    throw new BadRequestException("effectiveTo must be after effectiveFrom");
}

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    @Inject(EMBEDDING_PROVIDER) private readonly embedder: EmbeddingProvider,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  get providerInfo() {
    const e = this.embedder;
    return { mode: e.mode, provider: e.provider, model: e.model, dimensions: e.dimensions };
  }

  // ---------------------------------------------------------------- read

  async list(actor: StoreActor) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      // Current version per family, plus the newest version still waiting (draft, or approved awaiting index).
      const current = await tx.knowledgeItem.findMany({
        where: { merchantId: actor.merchantId, isCurrent: true },
        select: itemSelect,
      });
      const waiting = await tx.knowledgeItem.findMany({
        where: {
          merchantId: actor.merchantId,
          isCurrent: false,
          status: { in: ["DRAFT", "APPROVED"] },
        },
        orderBy: [{ familyId: "asc" }, { version: "desc" }],
        distinct: ["familyId"],
        select: itemSelect,
      });
      type Row = (typeof current)[number];
      const families = new Map<string, { current: Row | null; draft: Row | null }>();
      for (const r of current) families.set(r.familyId, { current: r, draft: null });
      for (const r of waiting) {
        const f = families.get(r.familyId) ?? { current: null, draft: null };
        f.draft = r;
        families.set(r.familyId, f);
      }
      return {
        embedding: this.providerInfo,
        families: [...families.entries()].map(([familyId, f]) => ({
          familyId,
          current: f.current && { ...f.current, body: undefined },
          draft: f.draft && { ...f.draft, body: undefined },
        })),
      };
    });
  }

  async get(actor: StoreActor, itemId: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const item = await tx.knowledgeItem.findFirst({
        where: { merchantId: actor.merchantId, id: itemId },
        select: {
          ...itemSelect,
          document: { select: { filename: true, mimeType: true, version: true } },
        },
      });
      if (!item) throw new NotFoundException();
      const versions = await tx.knowledgeItem.findMany({
        where: { merchantId: actor.merchantId, familyId: item.familyId },
        orderBy: { version: "desc" },
        select: {
          id: true,
          version: true,
          status: true,
          indexStatus: true,
          isCurrent: true,
          approvedAt: true,
          archivedAt: true,
        },
      });
      const chunks = item.publishedIndexGeneration
        ? await tx.knowledgeChunk.count({
            where: {
              merchantId: actor.merchantId,
              itemId,
              indexGeneration: item.publishedIndexGeneration,
            },
          })
        : 0;
      return { item, versions, publishedChunks: chunks, embedding: this.providerInfo };
    });
  }

  // ---------------------------------------------------------------- write (Owner)

  async create(
    actor: StoreActor,
    input: {
      kind: KnowledgeKind;
      title: string;
      body: string;
      effectiveFrom: Date | null;
      effectiveTo: Date | null;
    },
    documentId: string | null = null,
  ) {
    checkWindow(input.effectiveFrom, input.effectiveTo);
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      return this.createInTx(tx, actor, input, documentId);
    });
  }

  private async createInTx(
    tx: TenantTx,
    actor: StoreActor,
    input: {
      kind: KnowledgeKind;
      title: string;
      body: string;
      effectiveFrom: Date | null;
      effectiveTo: Date | null;
    },
    documentId: string | null,
  ) {
    {
      const item = await tx.knowledgeItem.create({
        data: {
          merchantId: actor.merchantId,
          familyId: randomUUID(),
          version: 1,
          documentId,
          ...input,
          status: "DRAFT",
          indexStatus: "PENDING",
          isCurrent: false,
        },
        select: itemSelect,
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "KNOWLEDGE_CREATE",
        resourceType: "KnowledgeItem",
        resourceId: item.id,
        outcome: "SUCCESS",
        metadata: { familyId: item.familyId, version: 1, kind: input.kind },
      });
      return item;
    }
  }

  /**
   * Edits a draft in place. Editing an approved version creates the next version as a new draft; the approved
   * version keeps serving until the new one is approved (and its index published).
   */
  async edit(
    actor: StoreActor,
    itemId: string,
    input: {
      kind: KnowledgeKind;
      title: string;
      body: string;
      effectiveFrom: Date | null;
      effectiveTo: Date | null;
    },
  ) {
    checkWindow(input.effectiveFrom, input.effectiveTo);
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const item = await this.lockItem(tx, actor.merchantId, itemId);
      if (item.archived_at) throw new ConflictException("archived knowledge cannot be edited");
      if (item.status === "DRAFT") {
        return tx.knowledgeItem.update({ where: { id: itemId }, data: input, select: itemSelect });
      }
      if (item.status !== "APPROVED" || !item.is_current) {
        throw new ConflictException(
          "only the current version or a draft can be edited (an approved version may still be indexing)",
        );
      }
      // Serialize version numbering per family (the family's current row is locked above).
      const pending = await tx.knowledgeItem.findFirst({
        where: {
          merchantId: actor.merchantId,
          familyId: item.family_id,
          isCurrent: false,
          status: { in: ["DRAFT", "APPROVED"] },
        },
        select: { id: true },
      });
      if (pending)
        throw new ConflictException("a newer version of this knowledge is already pending");
      const max = await tx.knowledgeItem.aggregate({
        where: { merchantId: actor.merchantId, familyId: item.family_id },
        _max: { version: true },
      });
      const next = await tx.knowledgeItem.create({
        data: {
          merchantId: actor.merchantId,
          familyId: item.family_id,
          version: (max._max.version ?? 0) + 1,
          documentId: item.document_id,
          ...input,
          status: "DRAFT",
          indexStatus: "PENDING",
          isCurrent: false,
        },
        select: itemSelect,
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "KNOWLEDGE_NEW_VERSION",
        resourceType: "KnowledgeItem",
        resourceId: next.id,
        outcome: "SUCCESS",
        metadata: { familyId: item.family_id, version: next.version },
      });
      return next;
    });
  }

  /**
   * Approves a draft. It becomes the family's current version only when its index is published; until then the
   * previous current version keeps serving (no retrieval gap, even if indexing fails).
   */
  async approve(actor: StoreActor, itemId: string) {
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const item = await this.lockItem(tx, actor.merchantId, itemId);
      if (item.status !== "DRAFT" || item.archived_at)
        throw new ConflictException("only a draft can be approved");
      if (!item.body.trim()) throw new BadRequestException("knowledge text is empty");
      await tx.$queryRaw`SELECT id FROM knowledge_items WHERE merchant_id = ${actor.merchantId}::uuid
        AND family_id = ${item.family_id}::uuid FOR UPDATE`;
      const archived = await tx.knowledgeItem.count({
        where: { merchantId: actor.merchantId, familyId: item.family_id, status: "ARCHIVED" },
      });
      if (archived > 0) throw new ConflictException("this knowledge is archived");
      await tx.knowledgeItem.update({
        where: { id: itemId },
        data: {
          status: "APPROVED",
          approvedByMemberId: actor.memberId,
          approvedAt: new Date(),
          indexStatus: "PENDING",
        },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "KNOWLEDGE_APPROVE",
        resourceType: "KnowledgeItem",
        resourceId: itemId,
        outcome: "SUCCESS",
        metadata: { familyId: item.family_id, version: item.version },
      });
    });
    // Approval stands even if indexing cannot run now (e.g. insufficient credits); the status shows FAILED.
    try {
      return { approved: true, index: await this.index(actor, itemId) };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() !== 401 && err.getStatus() !== 403) {
        return { approved: true, index: { indexStatus: "FAILED" as const, reason: err.message } };
      }
      throw err;
    }
  }

  /** Archives the whole family: no version of it is retrievable any more (FR-04.08). */
  async archive(actor: StoreActor, itemId: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const item = await this.lockItem(tx, actor.merchantId, itemId);
      await tx.$queryRaw`SELECT id FROM knowledge_items WHERE merchant_id = ${actor.merchantId}::uuid
        AND family_id = ${item.family_id}::uuid FOR UPDATE`;
      const now = new Date();
      const n = await tx.knowledgeItem.updateMany({
        where: {
          merchantId: actor.merchantId,
          familyId: item.family_id,
          status: { in: ["APPROVED", "DRAFT"] },
        },
        data: { status: "ARCHIVED", archivedAt: now },
      });
      if (n.count === 0) throw new ConflictException("already archived");
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "KNOWLEDGE_ARCHIVE",
        resourceType: "KnowledgeItem",
        resourceId: itemId,
        outcome: "SUCCESS",
        metadata: { familyId: item.family_id },
      });
      return { archived: n.count };
    });
  }

  /** Uploads a PDF/DOCX/TXT: validates and extracts text, keeps the original privately, creates a DRAFT. */
  async upload(actor: StoreActor, filename: string, bytes: Buffer) {
    let extracted;
    try {
      extracted = await extractKnowledgeText(bytes);
    } catch (e) {
      if (e instanceof KnowledgeExtractionError) {
        throw new UnprocessableEntityException({
          message: "the file could not be read",
          code: e.code,
        });
      }
      throw e;
    }
    // Authorize before writing anything.
    await this.prisma.withTenant(actor.merchantId, (tx) => lockStoreActor(tx, actor, ["OWNER"]));
    const documentId = randomUUID();
    const objectKey = `${actor.merchantId}/knowledge/${documentId}`;
    const safeName =
      filename.replace(/[^\p{L}\p{N}\p{M} ._()-]/gu, "_").slice(0, 200) || "document";
    await this.storage.put(objectKey, bytes, extracted.mime);
    try {
      const draft = await this.prisma.withTenant(actor.merchantId, async (tx) => {
        await lockStoreActor(tx, actor, ["OWNER"]);
        await tx.knowledgeDocument.create({
          data: {
            id: documentId,
            merchantId: actor.merchantId,
            createdByMemberId: actor.memberId,
            sourceKey: randomUUID(),
            version: 1,
            objectKey,
            filename: safeName,
            mimeType: extracted.mime,
            sizeBytes: BigInt(bytes.length),
            status: "EXTRACTED",
          },
        });
        await audit(tx, {
          merchantId: actor.merchantId,
          actorUserId: actor.userId,
          actorScope: "STORE",
          action: "KNOWLEDGE_DOCUMENT_UPLOAD",
          resourceType: "KnowledgeDocument",
          resourceId: documentId,
          outcome: "SUCCESS",
          metadata: {
            mimeType: extracted.mime,
            sizeBytes: bytes.length,
            truncated: extracted.truncated,
          },
        });
        return this.createInTx(
          tx,
          actor,
          {
            kind: "DOCUMENT",
            title: safeName.slice(0, 200),
            body: extracted.text,
            effectiveFrom: null,
            effectiveTo: null,
          },
          documentId,
        );
      });
      return { item: draft, warnings: extracted.warnings, truncated: extracted.truncated };
    } catch (e) {
      await this.storage.delete(objectKey).catch(() => undefined);
      throw e;
    }
  }

  // ---------------------------------------------------------------- indexing

  /**
   * Builds a new index generation for an approved current item. Credits are reserved before the embedding call
   * and settled from provider-reported usage; the generation is published only if the item is still current.
   * Retry after FAILED by calling this again (FR-04.08).
   */
  async index(actor: StoreActor, itemId: string) {
    const e = this.embedder;
    const prep = await this.prisma
      .withTenant(actor.merchantId, async (tx) => {
        await lockStoreActor(tx, actor, ["OWNER"]);
        const item = await this.lockItem(tx, actor.merchantId, itemId);
        if (item.status !== "APPROVED" || item.archived_at) {
          throw new ConflictException("only an approved, unarchived version can be indexed");
        }
        // Each attempt reserves exactly one hold under this item's prefix, so the attempt count (taken under the
        // item lock) yields a unique, increasing generation even if an older attempt is still running.
        const attempts = await tx.creditHold.count({
          where: { merchantId: actor.merchantId, callKey: { startsWith: `embed:${itemId}:` } },
        });
        const generation = Math.max(attempts, item.published_index_generation ?? 0) + 1;
        const chunks = chunkText(`${item.title}\n\n${item.body}`);
        if (chunks.length === 0) throw new BadRequestException("knowledge text is empty");
        // One attempt per call key; any unexpired HELD embedding hold for this item means a run is in flight.
        const callKey = `embed:${itemId}:${generation}:${randomUUID()}`;
        const inFlight = await tx.creditHold.findFirst({
          where: {
            merchantId: actor.merchantId,
            callKey: { startsWith: `embed:${itemId}:` },
            state: "HELD",
            expiresAt: { gt: new Date() },
            usageRecordAsHold: { status: "PENDING" }, // indeterminate runs await reconciliation, not retry
          },
          select: { id: true },
        });
        if (inFlight) throw new ConflictException("indexing is already in progress");
        const hold = await reserve(tx, actor.merchantId, {
          callKey,
          provider: e.provider,
          model: e.model,
          lines: [
            {
              category: "EMBEDDING_TOKENS",
              maxUnits: BigInt(maxTokensFor(chunks.map((c) => c.content))),
            },
          ],
          // Long enough for every batch at the provider timeout (20 s each), so the reaper never frees it first.
          holdMinutes: 10 + Math.ceil(chunks.length / EMBED_BATCH),
        });
        await tx.knowledgeItem.update({ where: { id: itemId }, data: { indexStatus: "INDEXING" } });
        return { generation, chunks, holdId: hold.holdId };
      })
      .catch(async (err: unknown) => {
        // Policy/validation failures before any provider call: show FAILED so the Owner can retry (FR-04.08).
        const policy =
          err instanceof HttpException &&
          (err.getStatus() === 402 ||
            err.getStatus() === 400 ||
            (err.getStatus() === 409 && err.message.startsWith("no published rate")));
        if (policy) {
          await this.setIndexStatus(actor.merchantId, itemId, "FAILED");
        }
        throw err;
      });

    const started = new Date();
    let vectors: number[][] = [];
    let usage = 0;
    let callId: string | null = null;
    try {
      for (let i = 0; i < prep.chunks.length; i += EMBED_BATCH) {
        const r = await e.embed(prep.chunks.slice(i, i + EMBED_BATCH).map((c) => c.content));
        vectors = vectors.concat(r.vectors);
        usage += r.usageTokens;
        callId = r.providerCallId ?? callId;
      }
    } catch (err) {
      const rejected = err instanceof EmbeddingRejectedError;
      await this.prisma.withTenant(actor.merchantId, async (tx) => {
        // A rejected batch was not billed: charge the batches already reported, release the rest.
        if (rejected && usage === 0) await release(tx, actor.merchantId, prep.holdId);
        else if (rejected)
          await settle(
            tx,
            actor.merchantId,
            prep.holdId,
            [{ category: "EMBEDDING_TOKENS", units: BigInt(usage) }],
            callId,
          );
        else await markIndeterminate(tx, actor.merchantId, prep.holdId);
        await tx.knowledgeItem.updateMany({
          where: { merchantId: actor.merchantId, id: itemId, indexStatus: "INDEXING" },
          data: { indexStatus: "FAILED" },
        });
      });
      await this.metrics.record(
        {
          merchantId: actor.merchantId,
          service: "RAG",
          type: "KNOWLEDGE_INDEX",
          logicalKey: `${itemId}:${prep.generation}`,
          stage: "API_RESULT",
        },
        started,
        "TERMINAL_FAILURE",
        rejected ? "PROVIDER_REJECTED" : "PROVIDER_INDETERMINATE",
      );
      return {
        indexStatus: "FAILED" as const,
        reason: rejected ? "PROVIDER_REJECTED" : "PROVIDER_INDETERMINATE",
      };
    }

    let unbilled = false;
    const published = await this.prisma.withTenant(actor.merchantId, async (tx) => {
      const settled = await settle(
        tx,
        actor.merchantId,
        prep.holdId,
        [{ category: "EMBEDDING_TOKENS", units: BigInt(usage) }],
        callId,
      );
      unbilled = settled.alreadySettled; // the hold expired first (should not happen with the sized hold)
      for (let i = 0; i < prep.chunks.length; i++) {
        const c = prep.chunks[i]!;
        const hash = createHash("sha256").update(c.content).digest();
        await tx.$executeRaw`INSERT INTO knowledge_chunks
          (merchant_id, item_id, ordinal, content, embedding, embedding_model, embedding_dimensions, content_hash, indexed_at, index_generation)
          VALUES (${actor.merchantId}::uuid, ${itemId}::uuid, ${c.ordinal}, ${c.content},
                  ${toVectorLiteral(vectors[i]!)}::vector, ${e.model}, ${e.dimensions}, ${hash}, now(), ${prep.generation})`;
      }
      // Publish only if this version is still approved and unarchived, and only forward (a newer generation of
      // it is never replaced by an older run). Publishing makes it the family's current version.
      const item = await this.lockItem(tx, actor.merchantId, itemId);
      await tx.$queryRaw`SELECT id FROM knowledge_items WHERE merchant_id = ${actor.merchantId}::uuid
        AND family_id = ${item.family_id}::uuid FOR UPDATE`;
      if (
        item.status !== "APPROVED" ||
        item.archived_at ||
        (item.published_index_generation ?? 0) >= prep.generation
      ) {
        await this.clearIndexing(tx, actor.merchantId, itemId);
        return false;
      }
      const newer = await tx.knowledgeItem.count({
        where: {
          merchantId: actor.merchantId,
          familyId: item.family_id,
          version: { gt: item.version },
          status: { in: ["APPROVED", "SUPERSEDED"] },
          publishedIndexGeneration: { not: null },
        },
      });
      if (newer > 0) {
        await this.clearIndexing(tx, actor.merchantId, itemId); // a newer version already went live
        return false;
      }
      await tx.knowledgeItem.updateMany({
        where: {
          merchantId: actor.merchantId,
          familyId: item.family_id,
          isCurrent: true,
          id: { not: itemId },
        },
        data: { isCurrent: false, status: "SUPERSEDED" },
      });
      const n = await tx.knowledgeItem.updateMany({
        where: { merchantId: actor.merchantId, id: itemId },
        data: {
          publishedIndexGeneration: prep.generation,
          indexStatus: "INDEXED",
          isCurrent: true,
        },
      });
      return n.count === 1;
    });
    await this.metrics.record(
      {
        merchantId: actor.merchantId,
        service: "RAG",
        type: "KNOWLEDGE_INDEX",
        logicalKey: `${itemId}:${prep.generation}`,
        stage: "API_RESULT",
      },
      started,
      "SUCCESS",
      unbilled ? "HOLD_EXPIRED_UNBILLED" : null,
    );
    return published
      ? {
          indexStatus: "INDEXED" as const,
          generation: prep.generation,
          chunks: prep.chunks.length,
          mode: e.mode,
        }
      : {
          indexStatus: "SUPERSEDED" as const,
          generation: prep.generation,
          chunks: prep.chunks.length,
          mode: e.mode,
        };
  }

  // ---------------------------------------------------------------- retrieval

  /**
   * Store-scoped semantic search. The query embedding is billed like any embedding call. Filters run before
   * ranking; results below the validated relevance floor are dropped (NO_MATCH ⇒ caller must not invent policy).
   * `merchantId` must come from server-side authorization (never from the model or the client body).
   */
  async retrieve(
    merchantId: string,
    query: string,
    opts: { topK?: number; callKey?: string; runId?: string | null; actor?: StoreActor } = {},
  ): Promise<{ outcome: "FOUND" | "NO_MATCH"; chunks: RetrievedChunk[]; mode: "MOCK" | "LIVE" }> {
    const e = this.embedder;
    const q = query.trim().slice(0, 2000);
    if (!q) throw new BadRequestException("query is empty");
    const topK = Math.min(Math.max(opts.topK ?? 5, 1), MAX_TOP_K);
    const callKey = opts.callKey ?? `query:${randomUUID()}`;
    const hold = await this.prisma.withTenant(merchantId, async (tx) => {
      if (opts.actor) await lockStoreActor(tx, opts.actor, ["OWNER", "STAFF"]);
      return reserve(tx, merchantId, {
        callKey,
        provider: e.provider,
        model: e.model,
        runId: opts.runId ?? null,
        lines: [{ category: "EMBEDDING_TOKENS", maxUnits: BigInt(maxTokensFor([q])) }],
        holdMinutes: 5,
      });
    });
    const started = new Date();
    let vector: number[];
    let result: Awaited<ReturnType<EmbeddingProvider["embed"]>>;
    try {
      result = await e.embed([q]);
      vector = result.vectors[0]!;
    } catch (err) {
      await this.prisma.withTenant(merchantId, async (tx) => {
        if (err instanceof EmbeddingRejectedError) await release(tx, merchantId, hold.holdId);
        else await markIndeterminate(tx, merchantId, hold.holdId);
      });
      await this.metrics.record(
        { merchantId, service: "RAG", type: "KNOWLEDGE_RETRIEVE", stage: "API_RESULT" },
        started,
        "TERMINAL_FAILURE",
        "EMBEDDING_FAILED",
      );
      throw new UnprocessableEntityException({
        message: "knowledge search is unavailable",
        code: "RETRIEVAL_FAILED",
      });
    }
    await this.prisma.withTenant(merchantId, (tx) =>
      settle(
        tx,
        merchantId,
        hold.holdId,
        [{ category: "EMBEDDING_TOKENS", units: BigInt(result.usageTokens) }],
        result.providerCallId,
      ),
    );
    const floor = MIN_SIMILARITY[e.model] ?? 0.3;
    const rows = await this.prisma.withTenant(
      merchantId,
      (tx) => tx.$queryRaw<
        {
          chunk_id: string;
          item_id: string;
          family_id: string;
          version: number;
          title: string;
          content: string;
          similarity: number;
        }[]
      >`
      SELECT c.id AS chunk_id, i.id AS item_id, i.family_id, i.version, i.title, c.content,
             1 - (c.embedding <=> ${toVectorLiteral(vector)}::vector) AS similarity
      FROM knowledge_items i
      JOIN knowledge_chunks c ON c.merchant_id = i.merchant_id AND c.item_id = i.id
        AND c.index_generation = i.published_index_generation
      WHERE i.merchant_id = ${merchantId}::uuid AND c.merchant_id = ${merchantId}::uuid
        AND i.status = 'APPROVED' AND i.is_current AND i.archived_at IS NULL AND i.index_status = 'INDEXED'
        AND (i.effective_from IS NULL OR i.effective_from <= now())
        AND (i.effective_to IS NULL OR i.effective_to > now())
        AND c.embedding_model = ${e.model} AND c.embedding_dimensions = ${e.dimensions} AND c.embedding IS NOT NULL
      ORDER BY c.embedding <=> ${toVectorLiteral(vector)}::vector, c.id
      LIMIT ${topK}`,
    );
    const chunks = rows
      .map((r) => ({
        chunkId: r.chunk_id,
        itemId: r.item_id,
        familyId: r.family_id,
        version: r.version,
        title: r.title,
        content: r.content,
        similarity: Number(r.similarity),
      }))
      .filter((r) => r.similarity >= floor);
    const outcome = chunks.length ? "FOUND" : "NO_MATCH";
    await this.metrics.record(
      { merchantId, service: "RAG", type: "KNOWLEDGE_RETRIEVE", stage: "API_RESULT" },
      started,
      "SUCCESS",
      null,
    );
    return { outcome, chunks, mode: e.mode };
  }

  // ---------------------------------------------------------------- helpers

  private async lockItem(tx: TenantTx, merchantId: string, itemId: string) {
    const rows = await tx.$queryRaw<
      {
        id: string;
        family_id: string;
        version: number;
        status: string;
        is_current: boolean;
        archived_at: Date | null;
        body: string;
        title: string;
        document_id: string | null;
        index_status: string;
        published_index_generation: number | null;
      }[]
    >`SELECT id, family_id, version, status, is_current, archived_at, body, title, document_id, index_status, published_index_generation
      FROM knowledge_items WHERE merchant_id = ${merchantId}::uuid AND id = ${itemId}::uuid FOR UPDATE`;
    if (!rows[0]) throw new NotFoundException();
    return rows[0];
  }

  /** An unpublished run must not leave the item showing INDEXING. */
  private async clearIndexing(tx: TenantTx, merchantId: string, itemId: string) {
    await tx.knowledgeItem.updateMany({
      where: { merchantId, id: itemId, indexStatus: "INDEXING" },
      data: { indexStatus: "SUPERSEDED" },
    });
  }

  private async setIndexStatus(merchantId: string, itemId: string, status: string) {
    await this.prisma
      .withTenant(merchantId, (tx) =>
        tx.knowledgeItem.updateMany({
          where: { merchantId, id: itemId, status: "APPROVED", archivedAt: null },
          data: { indexStatus: status },
        }),
      )
      .catch(() => undefined);
  }
}
