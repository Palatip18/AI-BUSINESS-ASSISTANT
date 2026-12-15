import { handleLinkCommand } from "./recipient-link.js";
import { randomUUID } from "node:crypto";
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { StoreActor } from "../auth/actor.js";
import { verifyPassword } from "../auth/password.js";
import { audit } from "../common/audit.js";
import { lockStoreActor } from "../common/authority.js";
import type { Env } from "../config/env.js";
import { PrismaService, type TenantTx } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { MetricsService } from "../metrics/metrics.service.js";
import { type CredentialKind, CredentialKeyring } from "./credential-crypto.js";
import { LINE_CLIENT, type LineClient } from "./line-client.js";
import { type NormalizedEvent, parseLineWebhook } from "./line-events.js";
import { verifyLineSignature } from "./line-signature.js";

/** Called after an inbound customer message is durably stored (AI module subscribes in TASK 011). */
export interface InboundMessage {
  merchantId: string;
  channelId: string;
  conversationId: string;
  messageId: string;
  customerId: string;
  /** In memory only; never stored (Data Dictionary). */
  replyToken: string | null;
}
export type InboundHandler = (m: InboundMessage) => Promise<void>;

interface ChannelRow {
  id: string;
  merchant_id: string;
  status: string;
  bot_user_id: string | null;
  config_revision: number;
  active_revision: number | null;
}

@Injectable()
export class LineService {
  private readonly log = new Logger("LINE");
  private readonly keyring: CredentialKeyring | null;
  private readonly handlers: InboundHandler[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService<Env, true>,
    @Inject(LINE_CLIENT) readonly client: LineClient,
  ) {
    const keys = config.get("LINE_CREDENTIAL_KEYS", { infer: true });
    const active = config.get("LINE_CREDENTIAL_ACTIVE_KEY", { infer: true });
    this.keyring = keys && active ? new CredentialKeyring(keys, active) : null;
  }

  onInbound(handler: InboundHandler): void {
    this.handlers.push(handler);
  }

  private ring(): CredentialKeyring {
    if (!this.keyring)
      throw new UnprocessableEntityException("credential encryption is not configured");
    return this.keyring;
  }

  webhookUrl(binding: string): string {
    return `${this.config.get("WEB_ORIGIN", { infer: true })}/api/webhooks/line/${binding}`;
  }

  // ---------------- Store Owner: status, connect/replace, disconnect (FR-01.06, SEC-12/13) ----------------

  async status(actor: StoreActor) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const ch = await tx.salesChannel.findFirst({
        where: { merchantId: actor.merchantId, status: { not: "DISCONNECTED" } },
        orderBy: { configRevision: "desc" },
        select: {
          webhookBinding: true,
          status: true,
          botUserId: true,
          verifiedAt: true,
          activatedAt: true,
          configRevision: true,
          activeRevision: true,
        },
      });
      return {
        provider: this.client.mode,
        connected: ch?.status === "ACTIVE",
        status: ch?.status ?? "NOT_CONNECTED",
        // Pending replacement exists when the latest revision is not the active one.
        pendingVerification: ch ? ch.activeRevision !== ch.configRevision : false,
        webhookUrl: ch ? this.webhookUrl(ch.webhookBinding) : null,
        botUserIdSuffix: ch?.botUserId ? ch.botUserId.slice(-6) : null,
        verifiedAt: ch?.verifiedAt ?? null,
        activatedAt: ch?.activatedAt ?? null,
      };
    });
  }

  /** Store Owner re-authentication for sensitive credential changes (SEC-12). */
  private async reauthenticate(actor: StoreActor, password: string): Promise<void> {
    const user = await this.prisma.userAccount.findUnique({
      where: { id: actor.userId },
      select: { passwordHash: true },
    });
    if (!user?.passwordHash)
      throw new ForbiddenException("set an account password to change LINE credentials");
    if (!(await verifyPassword(password, user.passwordHash))) {
      await this.prisma.withTenant(actor.merchantId, (tx) =>
        audit(tx, {
          merchantId: actor.merchantId,
          actorUserId: actor.userId,
          actorScope: "STORE",
          action: "line.reauth_failed",
          resourceType: "user_account",
          resourceId: actor.userId,
          outcome: "DENIED",
        }),
      );
      throw new UnauthorizedException("re-authentication failed");
    }
  }

  /**
   * Stores a new candidate credential pair at a new configuration revision (encrypted, PENDING). The current
   * active pair stays valid until the candidate is verified by a signed test webhook (SEC-13).
   */
  async connect(
    actor: StoreActor,
    input: { channelSecret: string; channelAccessToken: string; currentPassword: string },
  ) {
    await this.reauthenticate(actor, input.currentPassword);
    const ring = this.ring();
    const bot = await this.client.getBotInfo(input.channelAccessToken);
    if (!bot)
      throw new UnprocessableEntityException(
        "the access token was rejected by LINE (Get Bot Info)",
      );
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      let channel = (
        await tx.$queryRaw<ChannelRow[]>`
          SELECT id, merchant_id, status, bot_user_id, config_revision, active_revision FROM sales_channels
          WHERE merchant_id = ${actor.merchantId}::uuid AND status <> 'DISCONNECTED' FOR UPDATE`
      )[0];
      let revision: number;
      if (!channel) {
        revision = 1;
        const created = await tx.salesChannel.create({
          data: {
            merchantId: actor.merchantId,
            webhookBinding: randomUUID(),
            status: "PENDING",
            configRevision: revision,
          },
          select: { id: true },
        });
        channel = {
          id: created.id,
          merchant_id: actor.merchantId,
          status: "PENDING",
          bot_user_id: null,
          config_revision: revision,
          active_revision: null,
        };
      } else {
        revision = channel.config_revision + 1;
      }
      // Retire an older unverified candidate; never the active pair.
      await tx.lineCredential.updateMany({
        where: { merchantId: actor.merchantId, channelId: channel.id, status: "PENDING" },
        data: { status: "RETIRED", retiredAt: new Date() },
      });
      for (const [kind, value] of [
        ["CHANNEL_SECRET", input.channelSecret],
        ["CHANNEL_ACCESS_TOKEN", input.channelAccessToken],
      ] as [CredentialKind, string][]) {
        const enc = ring.encrypt(value, {
          merchantId: actor.merchantId,
          channelId: channel.id,
          kind,
          revision,
        });
        await tx.lineCredential.create({
          data: {
            merchantId: actor.merchantId,
            channelId: channel.id,
            kind,
            revision,
            ciphertext: enc.ciphertext,
            nonce: enc.nonce,
            authTag: enc.authTag,
            keyVersion: enc.keyVersion,
            status: "PENDING",
          },
        });
      }
      await tx.salesChannel.update({
        where: { id: channel.id },
        data: { configRevision: revision, candidateVerifiedAt: null },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "line.credentials_submitted",
        resourceType: "sales_channel",
        resourceId: channel.id,
        outcome: "SUCCESS",
        metadata: { revision },
      });
      const binding = await tx.salesChannel.findUniqueOrThrow({
        where: { id: channel.id },
        select: { webhookBinding: true },
      });
      return {
        status: "PENDING_VERIFICATION",
        webhookUrl: this.webhookUrl(binding.webhookBinding),
        // Next step for the Owner: set this URL in LINE Developers Console and press "Verify".
      };
    });
  }

  /** Disconnect: stop channel-dependent work and retire stored credentials (SEC-13). */
  async disconnect(actor: StoreActor, currentPassword: string): Promise<void> {
    await this.reauthenticate(actor, currentPassword);
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const ch = (
        await tx.$queryRaw<ChannelRow[]>`
          SELECT id, merchant_id, status, bot_user_id, config_revision, active_revision FROM sales_channels
          WHERE merchant_id = ${actor.merchantId}::uuid AND status <> 'DISCONNECTED' FOR UPDATE`
      )[0];
      if (!ch) throw new NotFoundException("no LINE channel");
      await tx.lineCredential.updateMany({
        where: {
          merchantId: actor.merchantId,
          channelId: ch.id,
          status: { in: ["PENDING", "ACTIVE"] },
        },
        data: { status: "RETIRED", retiredAt: new Date() },
      });
      await tx.salesChannel.update({
        where: { id: ch.id },
        data: { status: "DISCONNECTED", disconnectedAt: new Date(), activeRevision: null },
      });
      await tx.reportRecipient.updateMany({
        where: { merchantId: actor.merchantId, channelId: ch.id, disabledAt: null },
        data: { disabledAt: new Date(), status: "DISABLED" },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "line.disconnected",
        resourceType: "sales_channel",
        resourceId: ch.id,
        outcome: "SUCCESS",
      });
    });
  }

  /** Decrypts the ACTIVE credential of a kind for an active channel (backend use only; never returned). */
  async activeCredential(
    tx: TenantTx,
    merchantId: string,
    channelId: string,
    kind: CredentialKind,
  ): Promise<string> {
    const ch = await tx.salesChannel.findFirstOrThrow({
      where: { merchantId, id: channelId, status: "ACTIVE" },
    });
    const row = await tx.lineCredential.findFirstOrThrow({
      where: { merchantId, channelId, kind, status: "ACTIVE", revision: ch.activeRevision ?? -1 },
    });
    return this.ring().decrypt(row, { merchantId, channelId, kind, revision: row.revision });
  }

  // ---------------- Webhook ingress (SEC-05, AC-04) ----------------

  /**
   * Verifies the raw-body signature before parsing (active secret first, then the pending candidate), checks
   * the destination, deduplicates events per store and stores inbound customer messages.
   */
  async handleWebhook(
    binding: string,
    rawBody: Buffer,
    signature: string | undefined,
  ): Promise<{ status: number }> {
    const startedAt = new Date();
    const ring = this.keyring;
    if (!ring || !/^[0-9a-f-]{36}$/.test(binding)) return { status: 404 };

    const channel = await this.prisma.withWebhookBinding(binding, async (tx) =>
      tx.salesChannel.findFirst({
        where: { webhookBinding: binding, status: { not: "DISCONNECTED" } },
      }),
    );
    if (!channel) return { status: 404 };
    const merchantId = channel.merchantId;

    const creds = await this.prisma.withTenant(merchantId, (tx) =>
      tx.lineCredential.findMany({
        where: {
          merchantId,
          channelId: channel.id,
          kind: "CHANNEL_SECRET",
          status: { in: ["ACTIVE", "PENDING"] },
        },
      }),
    );
    // Decrypt lazily; a credential that fails authentication is treated as absent (fail closed, no 500).
    const secretOf = (status: string, revision: number | null): string | null => {
      const row = creds.find((c) => c.status === status && c.revision === revision);
      if (!row) return null;
      try {
        return ring.decrypt(row, {
          merchantId,
          channelId: channel.id,
          kind: "CHANNEL_SECRET",
          revision: row.revision,
        });
      } catch {
        this.log.warn("stored LINE credential failed authentication");
        return null;
      }
    };
    // A pending replacement (possibly the same secret with a new token) is checked first so it can be promoted.
    const pending = channel.configRevision !== channel.activeRevision;

    let body: ReturnType<typeof parseLineWebhook>;
    const parse = () => {
      body = parseLineWebhook(JSON.parse(rawBody.toString("utf8")) as unknown);
      return body;
    };

    const candidateSecret = pending ? secretOf("PENDING", channel.configRevision) : null;
    if (candidateSecret && verifyLineSignature(rawBody, candidateSecret, signature)) {
      try {
        parse();
      } catch {
        return { status: 400 };
      }
      const activated = await this.activateCandidate(
        merchantId,
        channel.id,
        channel.configRevision,
        body!.destination,
      );
      await this.metrics.record(
        {
          merchantId,
          service: "LINE",
          type: "LINE_CHANNEL_VERIFY",
          logicalKey: `${channel.id}:${channel.configRevision}`,
        },
        startedAt,
        activated ? "SUCCESS" : "TERMINAL_FAILURE",
        activated ? null : "VERIFICATION_FAILED",
      );
      return { status: activated ? 200 : 403 };
    }

    const activeSecret =
      channel.status === "ACTIVE" ? secretOf("ACTIVE", channel.activeRevision) : null;
    if (activeSecret && verifyLineSignature(rawBody, activeSecret, signature)) {
      try {
        parse();
      } catch {
        await this.metrics.record(
          { merchantId, service: "LINE", type: "LINE_WEBHOOK" },
          startedAt,
          "TERMINAL_FAILURE",
          "INVALID_PAYLOAD",
        );
        return { status: 400 };
      }
      if (body!.destination !== channel.botUserId) {
        await this.metrics.record(
          { merchantId, service: "LINE", type: "LINE_WEBHOOK" },
          startedAt,
          "TERMINAL_FAILURE",
          "DESTINATION_MISMATCH",
        );
        return { status: 403 };
      }
      await this.ingest(
        merchantId,
        channel.id,
        channel.activeRevision ?? 0,
        body!.destination,
        body!.events,
        startedAt,
      );
      return { status: 200 };
    }

    await this.metrics.record(
      { merchantId, service: "LINE", type: "LINE_WEBHOOK" },
      startedAt,
      "TERMINAL_FAILURE",
      "INVALID_SIGNATURE",
    );
    return { status: 401 };
  }

  /**
   * Promotes the candidate pair atomically when Get Bot Info (with the candidate token) returns the bot userId
   * that LINE put as `destination` in a webhook signed with the candidate secret (SEC-13).
   */
  private async activateCandidate(
    merchantId: string,
    channelId: string,
    revision: number,
    destination: string,
  ): Promise<boolean> {
    const token = await this.prisma.withTenant(merchantId, async (tx) => {
      const row = await tx.lineCredential.findFirst({
        where: { merchantId, channelId, kind: "CHANNEL_ACCESS_TOKEN", status: "PENDING", revision },
      });
      return row
        ? this.ring().decrypt(row, {
            merchantId,
            channelId,
            kind: "CHANNEL_ACCESS_TOKEN",
            revision,
          })
        : null;
    });
    if (!token) return false;
    const bot = await this.client.getBotInfo(token);
    if (!bot || bot.userId !== destination) return false;
    try {
      return await this.prisma.withTenant(merchantId, async (tx) => {
        const locked = (
          await tx.$queryRaw<ChannelRow[]>`
            SELECT id, merchant_id, status, bot_user_id, config_revision, active_revision FROM sales_channels
            WHERE merchant_id = ${merchantId}::uuid AND id = ${channelId}::uuid FOR UPDATE`
        )[0];
        if (!locked || locked.config_revision !== revision || locked.status === "DISCONNECTED")
          return false;
        await tx.lineCredential.updateMany({
          where: { merchantId, channelId, status: "ACTIVE" },
          data: { status: "RETIRED", retiredAt: new Date() },
        });
        await tx.lineCredential.updateMany({
          where: { merchantId, channelId, status: "PENDING", revision },
          data: { status: "ACTIVE", verifiedAt: new Date() },
        });
        const now = new Date();
        await tx.salesChannel.update({
          where: { id: channelId },
          data: {
            status: "ACTIVE",
            botUserId: destination,
            activeRevision: revision,
            verifiedAt: now,
            activatedAt: now,
            candidateVerifiedAt: now,
          },
        });
        await audit(tx, {
          merchantId,
          actorScope: "SYSTEM",
          action: "line.channel_activated",
          resourceType: "sales_channel",
          resourceId: channelId,
          outcome: "SUCCESS",
          metadata: { revision },
        });
        return true;
      });
    } catch (e) {
      // Another store already has this OA actively bound (partial unique index) → refuse.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
      throw e;
    }
  }

  private async ingest(
    merchantId: string,
    channelId: string,
    revision: number,
    destination: string,
    events: NormalizedEvent[],
    startedAt: Date,
  ) {
    for (const ev of events) {
      const stored = await this.prisma.withTenant(merchantId, async (tx) => {
        // Re-check inside the transaction: a disconnect or replacement committed meanwhile stops ingestion.
        const still = await tx.$queryRaw<{ ok: boolean }[]>`
          SELECT (status = 'ACTIVE' AND active_revision = ${revision}) AS ok FROM sales_channels
          WHERE merchant_id = ${merchantId}::uuid AND id = ${channelId}::uuid FOR SHARE`;
        if (!still[0]?.ok) return null;
        const created = await tx.webhookEvent.createMany({
          data: {
            merchantId,
            channelId,
            providerEventId: ev.webhookEventId,
            destination,
            status: "PENDING",
            verifiedConfigRevision: revision,
          },
          skipDuplicates: true,
        });
        if (created.count === 0) return null; // duplicate delivery: stored once (BR-11)
        const event = await tx.webhookEvent.findUniqueOrThrow({
          where: { merchantId_providerEventId: { merchantId, providerEventId: ev.webhookEventId } },
          select: { id: true },
        });
        if (ev.type !== "message" || !ev.userId || !ev.message) {
          await tx.webhookEvent.update({
            where: { id: event.id },
            data: { status: "IGNORED", processedAt: new Date() },
          });
          return null;
        }
        if (ev.message.kind === "text" && ev.message.text) {
          const handled = await handleLinkCommand(tx, {
            merchantId,
            channelId,
            revision,
            lineUserId: ev.userId,
            text: ev.message.text,
          });
          if (handled) {
            await tx.webhookEvent.update({
              where: { id: event.id },
              data: { status: "IGNORED", processedAt: new Date() },
            });
            return null;
          }
        }
        const identity = await tx.customerIdentity.findUnique({
          where: {
            merchantId_channelId_providerUserId: {
              merchantId,
              channelId,
              providerUserId: ev.userId,
            },
          },
          select: { customerId: true },
        });
        const customerId =
          identity?.customerId ??
          (await (async () => {
            const c = await tx.customer.create({ data: { merchantId }, select: { id: true } });
            await tx.customerIdentity.create({
              data: { merchantId, customerId: c.id, channelId, providerUserId: ev.userId! },
            });
            return c.id;
          })());
        const conversation =
          (await tx.conversation.findFirst({
            where: { merchantId, customerId, channelId, status: "OPEN" },
            select: { id: true },
          })) ??
          (await tx.conversation.create({
            data: { merchantId, customerId, channelId },
            select: { id: true },
          }));
        const message = await tx.message.create({
          data: {
            merchantId,
            conversationId: conversation.id,
            webhookEventId: event.id,
            direction: "INBOUND",
            senderType: "CUSTOMER",
            body: ev.message.text,
            kind: ev.message.kind.toUpperCase(),
            deliveryStatus: "RECEIVED",
            providerMessageId: ev.message.id,
          },
          select: { id: true },
        });
        await tx.conversation.update({
          where: { id: conversation.id },
          data: { updatedAt: new Date() },
        });
        await tx.webhookEvent.update({
          where: { id: event.id },
          data: { status: "PROCESSED", processedAt: new Date() },
        });
        return { conversationId: conversation.id, messageId: message.id, customerId };
      });
      await this.metrics.record(
        {
          merchantId,
          service: "LINE",
          type: "LINE_INBOUND_EVENT",
          logicalKey: ev.webhookEventId,
          stage: "INTERNAL_OPERATION",
        },
        startedAt,
        "SUCCESS",
        null,
      );
      if (stored) {
        for (const h of this.handlers) {
          await h({
            merchantId,
            channelId,
            ...stored,
            replyToken: ev.isRedelivery ? null : ev.replyToken,
          }).catch(() => this.log.warn("inbound handler failed"));
        }
      }
    }
  }
}
