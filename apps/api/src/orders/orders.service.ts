import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { StoreActor, StoreRole } from "../auth/actor.js";
import { audit } from "../common/audit.js";
import { lockStoreActor } from "../common/authority.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import {
  MAX_EVIDENCE_BYTES,
  OBJECT_STORAGE,
  type ObjectStorage,
  sniffEvidenceType,
} from "../storage/object-storage.js";
import * as engine from "./order-engine.js";
import { recordPendingPayment, verifyPayment, type VerifyInput } from "./payment-engine.js";

const STAFF: StoreRole[] = ["OWNER", "STAFF"];
const money = (v: bigint | null) => {
  if (v === null) return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error("amount exceeds safe integer range");
  return n;
};

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /**
   * Bounded expiry reconciliation, one order per short transaction (no lock-order conflicts with confirmation).
   * Runs before reservation and payment operations and on admin refresh (FR-05.04).
   */
  async reconcileExpired(merchantId: string, limit = 50): Promise<number> {
    let released = 0;
    while (
      released < limit &&
      (await this.prisma.withTenant(merchantId, (tx) => engine.reconcileOneExpired(tx, merchantId)))
    ) {
      released++;
    }
    return released;
  }

  /** Runs a store mutation with the actor's role re-checked under its account lock. */
  private mutate<T>(
    actor: StoreActor,
    roles: StoreRole[],
    fn: (tx: Prisma.TransactionClient, a: engine.Actor) => Promise<T>,
  ) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, roles);
      return fn(tx, { merchantId: actor.merchantId, memberId: actor.memberId });
    });
  }

  async list(
    actor: StoreActor,
    q: { state?: string; customerId?: string; page: number; pageSize: number },
  ) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const where: Prisma.OrderWhereInput = {
        merchantId: actor.merchantId,
        ...(q.state ? { state: q.state } : {}),
        ...(q.customerId ? { customerId: q.customerId } : {}),
      };
      const [rows, total] = [
        await tx.order.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          select: {
            id: true,
            number: true,
            state: true,
            totalMinor: true,
            createdAt: true,
            customer: { select: { id: true, displayName: true } },
            _count: {
              select: {
                supportCaseAsOrders: { where: { status: { notIn: ["RESOLVED", "CLOSED"] } } },
              },
            },
          },
        }),
        await tx.order.count({ where }),
      ];
      return {
        items: rows.map((o) => ({
          id: o.id,
          number: o.number,
          state: o.state,
          totalMinor: Number(o.totalMinor),
          createdAt: o.createdAt,
          customer: o.customer,
          // ISSUE is a flag derived from open cases, not an order state (SRS §6).
          issue: o._count.supportCaseAsOrders > 0,
        })),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  async get(actor: StoreActor, orderId: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const o = await tx.order.findFirst({
        where: { merchantId: actor.merchantId, id: orderId },
        select: {
          id: true,
          number: true,
          state: true,
          version: true,
          shippingMinor: true,
          totalMinor: true,
          recipientName: true,
          phone: true,
          address: true,
          createdAt: true,
          conversationId: true,
          customer: { select: { id: true, displayName: true } },
          orderItemAsOrders: {
            orderBy: { id: "asc" },
            select: {
              id: true,
              variantId: true,
              skuSnapshot: true,
              nameSnapshot: true,
              salesUnitSnapshot: true,
              unitPriceMinor: true,
              qty: true,
              stockReservationAsOrderItems: { select: { state: true, expiresAt: true, qty: true } },
            },
          },
          orderEventAsOrders: {
            orderBy: { createdAt: "asc" },
            select: {
              type: true,
              oldState: true,
              newState: true,
              createdAt: true,
              actorMemberId: true,
            },
          },
          paymentAsOrders: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              status: true,
              amountMinor: true,
              reference: true,
              evidenceId: true,
              reviewReason: true,
              confirmedAt: true,
              createdAt: true,
            },
          },
          shippingRecordAsOrder: {
            select: {
              carrier: true,
              trackingCode: true,
              status: true,
              shippedAt: true,
              completedAt: true,
            },
          },
          supportCaseAsOrders: {
            select: { id: true, category: true, status: true, reason: true, createdAt: true },
          },
        },
      });
      if (!o) throw new NotFoundException();
      const draft = o.state === "DRAFT" || o.state === "WAITING_VARIANT";
      const quote = draft ? await engine.quoteOrder(tx, actor.merchantId, o.id, o.version) : null;
      return {
        id: o.id,
        number: o.number,
        state: o.state,
        version: o.version,
        createdAt: o.createdAt,
        conversationId: o.conversationId,
        customer: o.customer,
        shippingMinor: money(o.shippingMinor),
        totalMinor: Number(o.totalMinor),
        address: { recipientName: o.recipientName, phone: o.phone, address: o.address },
        items: o.orderItemAsOrders.map((i) => ({
          id: i.id,
          variantId: i.variantId,
          sku: i.skuSnapshot,
          name: i.nameSnapshot,
          salesUnit: i.salesUnitSnapshot,
          unitPriceMinor: Number(i.unitPriceMinor),
          qty: i.qty,
          reservation:
            i.stockReservationAsOrderItems.find((r) => r.state === "HELD") ??
            i.stockReservationAsOrderItems.at(-1) ??
            null,
        })),
        quote: quote && {
          subtotalMinor: Number(quote.subtotalMinor),
          shippingMinor: money(quote.shippingMinor),
          totalMinor: Number(quote.totalMinor),
          summaryHash: quote.summaryHash,
          shippingConfigured: quote.shippingMinor !== null,
        },
        // Payment verification is Owner-only: staff see status, not amounts/references/evidence/reasons.
        payments: o.paymentAsOrders.map((p) =>
          actor.role === "OWNER"
            ? { ...p, amountMinor: money(p.amountMinor) }
            : { id: p.id, status: p.status, confirmedAt: p.confirmedAt, createdAt: p.createdAt },
        ),
        shipping: o.shippingRecordAsOrder,
        cases: o.supportCaseAsOrders.map((c) =>
          actor.role === "OWNER" ? c : { ...c, reason: null },
        ),
        issue: o.supportCaseAsOrders.some((c) => c.status !== "RESOLVED" && c.status !== "CLOSED"),
        events: o.orderEventAsOrders,
      };
    });
  }

  createDraft(actor: StoreActor, input: { customerId: string; items: engine.ItemRequest[] }) {
    return this.mutate(actor, STAFF, (tx, a) => engine.createDraft(tx, a, input));
  }

  replaceItems(actor: StoreActor, orderId: string, version: number, items: engine.ItemRequest[]) {
    return this.mutate(actor, STAFF, (tx, a) =>
      engine.replaceDraftItems(tx, a, orderId, version, items),
    );
  }

  setWaitingVariant(actor: StoreActor, orderId: string, waiting: boolean) {
    return this.mutate(actor, STAFF, (tx, a) => engine.setWaitingVariant(tx, a, orderId, waiting));
  }

  async confirm(actor: StoreActor, input: Omit<engine.ConfirmInput, "webhookEventId">) {
    await this.reconcileExpired(actor.merchantId);
    return this.mutate(actor, STAFF, (tx, a) => engine.confirmOrder(tx, a, input));
  }

  cancel(actor: StoreActor, orderId: string) {
    return this.mutate(actor, STAFF, (tx, a) => engine.cancelOrder(tx, a, orderId));
  }

  setAddress(actor: StoreActor, orderId: string, input: engine.AddressInput) {
    return this.mutate(actor, STAFF, (tx, a) => engine.setAddress(tx, a, orderId, input));
  }

  ship(actor: StoreActor, orderId: string, carrier: string, trackingCode: string) {
    return this.mutate(actor, STAFF, (tx, a) =>
      engine.markShipped(tx, a, orderId, carrier, trackingCode),
    );
  }

  complete(actor: StoreActor, orderId: string) {
    return this.mutate(actor, STAFF, (tx, a) => engine.markCompleted(tx, a, orderId));
  }

  async reconcile(actor: StoreActor) {
    await this.mutate(actor, STAFF, () => Promise.resolve());
    return this.reconcileExpired(actor.merchantId, 200);
  }

  /** Protected admin upload of payment evidence (FR-06.01): private object + PENDING_VERIFICATION payment. */
  async uploadEvidence(
    actor: StoreActor,
    orderId: string,
    bytes: Buffer,
  ): Promise<{ paymentId: string; evidenceId: string }> {
    if (bytes.length === 0 || bytes.length > MAX_EVIDENCE_BYTES)
      throw new BadRequestException("file must be 1 byte to 5 MB");
    const contentType = sniffEvidenceType(bytes);
    if (!contentType)
      throw new BadRequestException("only PNG, JPEG, WebP or PDF evidence is accepted");
    const evidenceId = randomUUID();
    const objectKey = `${actor.merchantId}/evidence/${evidenceId}`;
    // Validate first so no object is written for a foreign, missing or unconfirmed order.
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      const order = await tx.order.findFirst({
        where: { merchantId: actor.merchantId, id: orderId },
        select: { state: true },
      });
      if (!order) throw new NotFoundException();
      if (order.state === "DRAFT" || order.state === "WAITING_VARIANT") {
        throw new ConflictException("the order is not confirmed yet");
      }
    });
    await this.storage.put(objectKey, bytes, contentType);
    const sha256 = new Uint8Array(createHash("sha256").update(bytes).digest());
    try {
      return await this.recordEvidence(
        actor,
        orderId,
        evidenceId,
        objectKey,
        contentType,
        bytes.length,
        sha256,
      );
    } catch (e) {
      await this.storage.delete(objectKey).catch(() => undefined); // no orphan object when the DB step fails
      throw e;
    }
  }

  private recordEvidence(
    actor: StoreActor,
    orderId: string,
    evidenceId: string,
    objectKey: string,
    contentType: string,
    size: number,
    sha256: Uint8Array<ArrayBuffer>,
  ): Promise<{ paymentId: string; evidenceId: string }> {
    return this.mutate(actor, STAFF, async (tx, a) => {
      await tx.evidenceFile.create({
        data: {
          id: evidenceId,
          merchantId: a.merchantId,
          uploaderMemberId: a.memberId,
          objectKey,
          contentType,
          sizeBytes: BigInt(size),
          sha256,
          status: "STORED",
        },
      });
      const paymentId = await recordPendingPayment(tx, a, orderId, evidenceId);
      return { paymentId, evidenceId };
    });
  }

  /** Evidence is shown only to the Store Owner (payment verification is Owner-only, SRS §3.2). */
  async evidence(
    actor: StoreActor,
    evidenceId: string,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    const file = await this.prisma.withTenant(actor.merchantId, (tx) =>
      tx.evidenceFile.findFirst({
        where: { merchantId: actor.merchantId, id: evidenceId, purgedAt: null },
        select: { objectKey: true, contentType: true },
      }),
    );
    if (!file) throw new NotFoundException();
    return { bytes: await this.storage.get(file.objectKey), contentType: file.contentType };
  }

  async verifyPayment(actor: StoreActor, input: VerifyInput) {
    await this.reconcileExpired(actor.merchantId);
    return this.mutate(actor, ["OWNER"], async (tx, a) => {
      const outcome = await verifyPayment(tx, a, input);
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: outcome.status === "CONFIRMED" ? "payment.confirm" : "payment.reject",
        resourceType: "payment",
        resourceId: input.paymentId,
        outcome: "SUCCESS",
      });
      return outcome;
    });
  }

  // ---- minimal customer records for staff-created orders (LINE customers arrive in TASK 009) ----
  createCustomer(
    actor: StoreActor,
    input: { displayName: string; phone: string | null; address: string | null },
  ) {
    return this.mutate(actor, STAFF, (tx, a) =>
      tx.customer.create({
        data: { merchantId: a.merchantId, ...input },
        select: { id: true, displayName: true },
      }),
    );
  }

  /** FR-03.05: Owner/Staff maintain customer details (archived customers cannot be edited). */
  updateCustomer(
    actor: StoreActor,
    id: string,
    input: { displayName: string; phone: string | null; address: string | null },
  ) {
    return this.mutate(actor, STAFF, async (tx, a) => {
      const n = await tx.customer.updateMany({
        where: { merchantId: a.merchantId, id, archivedAt: null },
        data: input,
      });
      if (n.count === 0) throw new NotFoundException();
      await audit(tx, {
        merchantId: a.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "CUSTOMER_UPDATE",
        resourceType: "Customer",
        resourceId: id,
        outcome: "SUCCESS",
      });
      return tx.customer.findFirstOrThrow({
        where: { merchantId: a.merchantId, id },
        select: { id: true, displayName: true, phone: true, address: true },
      });
    });
  }

  /**
   * FR-03.05 / BR-13: archive (Owner only) hides the customer from lists and new drafts; history (orders,
   * conversations, cases) is kept. Refused while the customer has an order still in progress.
   */
  archiveCustomer(actor: StoreActor, id: string) {
    return this.mutate(actor, ["OWNER"], async (tx, a) => {
      // Lock the customer so a concurrent draft (which takes FOR SHARE) cannot slip in between check and archive.
      await tx.$queryRaw`SELECT id FROM customers WHERE merchant_id = ${a.merchantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const active = await tx.order.count({
        where: {
          merchantId: a.merchantId,
          customerId: id,
          state: {
            in: ["RESERVED_WAITING_PAYMENT", "PAID_WAITING_ADDRESS", "READY_TO_SHIP", "SHIPPED"],
          },
        },
      });
      if (active > 0) throw new ConflictException("the customer has orders in progress");
      const n = await tx.customer.updateMany({
        where: { merchantId: a.merchantId, id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (n.count === 0) throw new NotFoundException();
      await audit(tx, {
        merchantId: a.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "CUSTOMER_ARCHIVE",
        resourceType: "Customer",
        resourceId: id,
        outcome: "SUCCESS",
      });
      return { archived: true };
    });
  }

  listCustomers(actor: StoreActor, search: string | undefined, page: number, pageSize: number) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const where: Prisma.CustomerWhereInput = {
        merchantId: actor.merchantId,
        archivedAt: null,
        ...(search ? { displayName: { contains: search, mode: "insensitive" } } : {}),
      };
      const [items, total] = [
        await tx.customer.findMany({
          where,
          orderBy: [{ displayName: "asc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: { id: true, displayName: true, phone: true },
        }),
        await tx.customer.count({ where }),
      ];
      return { items, total, page, pageSize };
    });
  }
}
