import { randomUUID } from "node:crypto";
import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { StoreActor } from "../auth/actor.js";
import { audit } from "../common/audit.js";
import { lockStoreActor } from "../common/authority.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LINE_CLIENT, type LineClient } from "../line/line-client.js";
import { LineService } from "../line/line.service.js";
import { MetricsService } from "../metrics/metrics.service.js";

/** Store inbox: AI switch, conversations, human takeover and replies, support cases, AI traces (FR-03, FR-04). */
@Injectable()
export class InboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly line: LineService,
    @Inject(LINE_CLIENT) private readonly lineClient: LineClient,
  ) {}

  /** FR-04.12: store-wide AI switch (Owner). Re-enabling does not replay old messages (only new ones trigger). */
  async setAi(actor: StoreActor, enabled: boolean) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      await tx.merchantSettings.update({
        where: { merchantId: actor.merchantId },
        data: { aiEnabled: enabled, updatedAt: new Date() },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: enabled ? "AI_ENABLE" : "AI_DISABLE",
        resourceType: "MerchantSettings",
        resourceId: actor.merchantId,
        outcome: "SUCCESS",
      });
      return { aiEnabled: enabled };
    });
  }

  async conversations(
    actor: StoreActor,
    page: number,
    pageSize: number,
    f: { filter: "all" | "takeover" | "openCase"; q?: string } = { filter: "all" },
  ) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const where = {
        merchantId: actor.merchantId,
        ...(f.filter === "takeover" ? { takeover: true } : {}),
        ...(f.filter === "openCase"
          ? { supportCaseAsConversations: { some: { status: "OPEN" as const } } }
          : {}),
        ...(f.q ? { customer: { displayName: { contains: f.q, mode: "insensitive" as const } } } : {}),
      };
      const rows = await tx.conversation.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          status: true,
          takeover: true,
          updatedAt: true,
          customer: { select: { id: true, displayName: true } },
          messageAsConversations: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { body: true, direction: true, senderType: true, createdAt: true },
          },
          supportCaseAsConversations: { where: { status: "OPEN" }, select: { id: true } },
        },
      });
      const total = await tx.conversation.count({ where });
      const s = await tx.merchantSettings.findFirst({
        where: { merchantId: actor.merchantId },
        select: { aiEnabled: true } });
      return {
        aiEnabled: s?.aiEnabled ?? false,
        total,
        items: rows.map((r) => ({
          id: r.id,
          status: r.status,
          takeover: r.takeover,
          updatedAt: r.updatedAt,
          customer: r.customer,
          lastMessage: r.messageAsConversations[0] ?? null,
          openCases: r.supportCaseAsConversations.length,
        })),
      };
    });
  }

  /** Conversation with messages, open cases and AI runs (sources and tools) for staff review (FR-04.07/11). */
  async conversation(actor: StoreActor, id: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const c = await tx.conversation.findFirst({
        where: { merchantId: actor.merchantId, id },
        select: {
          id: true,
          status: true,
          takeover: true,
          customer: { select: { id: true, displayName: true } },
        },
      });
      if (!c) throw new NotFoundException();
      const messages = await tx.message.findMany({
        where: { merchantId: actor.merchantId, conversationId: id },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          direction: true,
          senderType: true,
          body: true,
          kind: true,
          deliveryStatus: true,
          orderId: true,
          createdAt: true,
        },
      });
      const runs = await tx.aiRun.findMany({
        where: { merchantId: actor.merchantId, conversationId: id },
        orderBy: { startedAt: "desc" },
        take: 20,
        select: {
          id: true,
          status: true,
          model: true,
          outcome: true,
          errorCode: true,
          triggerMessageId: true,
          startedAt: true,
          finishedAt: true,
          aiRunSourceAsRuns: {
            orderBy: { rank: "asc" },
            select: {
              rank: true,
              similarity: true,
              knowledgeVersion: true,
              chunk: { select: { id: true, item: { select: { id: true, title: true } } } },
            },
          },
          aiToolTraceAsRuns: {
            orderBy: { sequence: "asc" },
            select: { sequence: true, toolName: true, outcome: true },
          },
          usageRecordAsRuns: {
            select: { provider: true, model: true, status: true, chargeMinor: true },
          },
        },
      });
      const cases = await tx.supportCase.findMany({
        where: { merchantId: actor.merchantId, conversationId: id },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          category: true,
          reason: true,
          customerReported: true,
          verifiedSummary: true,
          status: true,
          createdAt: true,
        },
      });
      return {
        conversation: c,
        messages: messages.reverse(),
        cases,
        runs: runs.map((r) => ({
          ...r,
          usageRecordAsRuns: undefined,
          usage: r.usageRecordAsRuns.map((u) => ({ ...u, chargeMinor: Number(u.chargeMinor) })),
        })),
      };
    });
  }

  async setTakeover(actor: StoreActor, id: string, takeover: boolean) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      const n = await tx.conversation.updateMany({
        where: { merchantId: actor.merchantId, id },
        data: { takeover },
      });
      if (n.count === 0) throw new NotFoundException();
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: takeover ? "CONVERSATION_TAKEOVER" : "CONVERSATION_RELEASE_TO_AI",
        resourceType: "Conversation",
        resourceId: id,
        outcome: "SUCCESS",
      });
      return { takeover };
    });
  }

  /** Staff reply (push message); recorded with the human sender. */
  async reply(actor: StoreActor, id: string, text: string) {
    const prepared = await this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      const c = await tx.conversation.findFirst({
        where: { merchantId: actor.merchantId, id },
        select: { channelId: true, customerId: true, channel: { select: { status: true } } },
      });
      if (!c) throw new NotFoundException();
      if (c.channel.status !== "ACTIVE") throw new ConflictException("LINE is not connected");
      const identity = await tx.customerIdentity.findFirst({
        where: { merchantId: actor.merchantId, customerId: c.customerId, channelId: c.channelId },
        select: { providerUserId: true },
      });
      if (!identity)
        throw new ConflictException("the customer has no LINE identity on this channel");
      const token = await this.line.activeCredential(
        tx,
        actor.merchantId,
        c.channelId,
        "CHANNEL_ACCESS_TOKEN",
      );
      // A human reply takes the conversation over so the AI does not answer alongside staff (FR-07.02).
      await tx.conversation.update({ where: { id }, data: { takeover: true } });
      const messageId = randomUUID();
      await tx.message.create({
        data: {
          id: messageId,
          merchantId: actor.merchantId,
          conversationId: id,
          humanSenderId: actor.memberId,
          direction: "OUTBOUND",
          senderType: "STAFF",
          body: text,
          kind: "TEXT",
          deliveryStatus: "PENDING",
        },
      });
      return { token, to: identity.providerUserId, messageId };
    });
    const result = await this.lineClient.push(
      prepared.token,
      prepared.to,
      [{ type: "text", text }],
      prepared.messageId,
    );
    await this.prisma.withTenant(actor.merchantId, (tx) =>
      tx.message.update({
        where: { id: prepared.messageId },
        data: { deliveryStatus: result.accepted ? "ACCEPTED" : "FAILED" },
      }),
    );
    await this.metrics.record(
      {
        merchantId: actor.merchantId,
        service: "LINE",
        type: "LINE_SEND",
        logicalKey: prepared.messageId,
        stage: "PROVIDER_ACCEPTANCE",
      },
      null,
      result.accepted ? "SUCCESS" : "TERMINAL_FAILURE",
      result.accepted ? null : (result.reasonCode ?? "REJECTED"),
    );
    return {
      messageId: prepared.messageId,
      deliveryStatus: result.accepted ? "ACCEPTED" : "FAILED",
    };
  }

  /** FR-07.02: list with filters and pagination. */
  async cases(
    actor: StoreActor,
    q: {
      status: "OPEN" | "RESOLVED";
      category?: string;
      assigned?: "me" | "none";
      page: number;
      pageSize: number;
    },
  ) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const where: Prisma.SupportCaseWhereInput = {
        merchantId: actor.merchantId,
        status:
          q.status === "OPEN" ? { notIn: ["RESOLVED", "CLOSED"] } : { in: ["RESOLVED", "CLOSED"] },
        ...(q.category ? { category: q.category } : {}),
        ...(q.assigned === "me" ? { assignedMemberId: actor.memberId } : {}),
        ...(q.assigned === "none" ? { assignedMemberId: null } : {}),
      };
      const items = await tx.supportCase.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          category: true,
          reason: true,
          customerReported: true,
          verifiedSummary: true,
          status: true,
          createdAt: true,
          conversationId: true,
          orderId: true,
          assignedMemberId: true,
          customer: { select: { displayName: true } },
        },
      });
      const total = await tx.supportCase.count({ where });
      return { items, total, page: q.page, pageSize: q.pageSize };
    });
  }

  /** FR-07.01: staff open a case with store/customer/conversation/order context; one active case per issue. */
  async createCase(
    actor: StoreActor,
    input: {
      customerId: string;
      conversationId: string | null;
      orderId: string | null;
      category: string;
      reason: string;
      customerReported: string | null;
      verifiedSummary: string | null;
    },
  ) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      const m = actor.merchantId;
      const customer = await tx.customer.findFirst({
        where: { merchantId: m, id: input.customerId },
        select: { id: true },
      });
      if (!customer) throw new NotFoundException("customer not found");
      // Composite FKs also bind conversation/order to this customer; checked here for a clear error.
      if (input.conversationId) {
        const c = await tx.conversation.count({
          where: { merchantId: m, id: input.conversationId, customerId: input.customerId },
        });
        if (!c) throw new NotFoundException("conversation not found for this customer");
      }
      if (input.orderId) {
        const o = await tx.order.count({
          where: { merchantId: m, id: input.orderId, customerId: input.customerId },
        });
        if (!o) throw new NotFoundException("order not found for this customer");
      }
      const dedupKey = `${input.category}:${input.orderId ?? input.conversationId ?? input.customerId}`;
      const created = await tx.supportCase.createMany({
        data: { merchantId: m, ...input, dedupKey, status: "OPEN", assignedMemberId: null },
        skipDuplicates: true,
      });
      const open = await tx.supportCase.findFirstOrThrow({
        where: { merchantId: m, dedupKey, status: { notIn: ["RESOLVED", "CLOSED"] } },
        select: { id: true, status: true, category: true },
      });
      if (created.count === 1) {
        await tx.supportCaseEvent.create({
          data: {
            merchantId: m,
            caseId: open.id,
            actorMemberId: actor.memberId,
            type: "CREATED_BY_STAFF",
          },
        });
        await audit(tx, {
          merchantId: m,
          actorUserId: actor.userId,
          actorScope: "STORE",
          action: "SUPPORT_CASE_CREATE",
          resourceType: "SupportCase",
          resourceId: open.id,
          outcome: "SUCCESS",
        });
      }
      return { ...open, existing: created.count === 0 };
    });
  }

  /** FR-07.02: assign to an active member of this store (or unassign with null). */
  async assignCase(actor: StoreActor, id: string, memberId: string | null) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      if (memberId) {
        const member = await tx.merchantMember.count({
          where: { merchantId: actor.merchantId, id: memberId, revokedAt: null },
        });
        if (!member) throw new NotFoundException("member not found");
      }
      const n = await tx.supportCase.updateMany({
        where: { merchantId: actor.merchantId, id, status: { notIn: ["RESOLVED", "CLOSED"] } },
        data: { assignedMemberId: memberId },
      });
      if (n.count === 0) throw new ConflictException("case not found or not open");
      await tx.supportCaseEvent.create({
        data: {
          merchantId: actor.merchantId,
          caseId: id,
          actorMemberId: actor.memberId,
          type: memberId ? "ASSIGNED" : "UNASSIGNED",
        },
      });
      return { assignedMemberId: memberId };
    });
  }

  /** FR-07.02: add a staff note to the case history (customer words stay separate from verified facts). */
  async noteCase(actor: StoreActor, id: string, note: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      const c = await tx.supportCase.count({ where: { merchantId: actor.merchantId, id } });
      if (!c) throw new NotFoundException();
      await tx.supportCaseEvent.create({
        data: {
          merchantId: actor.merchantId,
          caseId: id,
          actorMemberId: actor.memberId,
          type: "NOTE",
          note,
        },
      });
      return { noted: true };
    });
  }

  async caseHistory(actor: StoreActor, id: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const c = await tx.supportCase.findFirst({
        where: { merchantId: actor.merchantId, id },
        select: { id: true },
      });
      if (!c) throw new NotFoundException();
      // AI and human actions are distinguished: aiRunId vs actorMemberId (FR-07.04).
      return tx.supportCaseEvent.findMany({
        where: { merchantId: actor.merchantId, caseId: id },
        orderBy: { createdAt: "asc" },
        select: { type: true, note: true, actorMemberId: true, aiRunId: true, createdAt: true },
      });
    });
  }

  /**
   * FR-04.06 / FR-07.02: staff resolve a case with a verified note. When no open handoff case remains for the
   * conversation, AI replies resume on the next incoming message (still subject to AI switch and credits).
   */
  async resolveCase(actor: StoreActor, id: string, note: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      const m = actor.merchantId;
      const target = await tx.supportCase.findFirst({
        where: { merchantId: m, id, status: { notIn: ["RESOLVED", "CLOSED"] } },
        select: { conversationId: true, category: true, createdAt: true },
      });
      if (!target) throw new ConflictException("case not found or already resolved");
      const done = await tx.supportCase.updateMany({
        where: { merchantId: m, id, status: { notIn: ["RESOLVED", "CLOSED"] } },
        data: { status: "RESOLVED", verifiedSummary: note },
      });
      if (done.count === 0) throw new ConflictException("case not found or already resolved");
      await tx.supportCaseEvent.create({
        data: { merchantId: m, caseId: id, actorMemberId: actor.memberId, type: "RESOLVED", note },
      });
      let aiResumed = false;
      if (target.conversationId && target.category === "AI_HANDOFF") {
        const remaining = await tx.supportCase.count({
          where: {
            merchantId: m,
            conversationId: target.conversationId,
            category: "AI_HANDOFF",
            status: { notIn: ["RESOLVED", "CLOSED"] },
          },
        });
        // A deliberate staff takeover after this case opened stays in force: staff release it themselves.
        const manual = await tx.auditLog.count({
          where: {
            merchantId: m,
            action: "CONVERSATION_TAKEOVER",
            resourceId: target.conversationId,
            createdAt: { gt: target.createdAt },
          },
        });
        if (remaining === 0 && manual === 0) {
          await tx.conversation.updateMany({
            where: { merchantId: m, id: target.conversationId },
            data: { takeover: false },
          });
          aiResumed = true;
        }
      }
      await audit(tx, {
        merchantId: m,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "SUPPORT_CASE_RESOLVE",
        resourceType: "SupportCase",
        resourceId: id,
        outcome: "SUCCESS",
        metadata: { aiResumed },
      });
      return { status: "RESOLVED", aiResumed };
    });
  }

  /** FR-07.02: reopen a resolved case (refused if another active case already covers the same issue). */
  async reopenCase(actor: StoreActor, id: string) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER", "STAFF"]);
      const m = actor.merchantId;
      const c = await tx.supportCase.findFirst({
        where: { merchantId: m, id, status: { in: ["RESOLVED", "CLOSED"] } },
        select: { dedupKey: true, conversationId: true, category: true },
      });
      if (!c) throw new ConflictException("case not found or not resolved");
      const active = await tx.supportCase.count({
        where: { merchantId: m, dedupKey: c.dedupKey, status: { notIn: ["RESOLVED", "CLOSED"] } },
      });
      if (active) throw new ConflictException("another active case already covers this issue");
      const reopened = await tx.supportCase.updateMany({
        where: { merchantId: m, id, status: { in: ["RESOLVED", "CLOSED"] } },
        data: { status: "OPEN" },
      });
      if (reopened.count === 0) throw new ConflictException("case not found or not resolved");
      await tx.supportCaseEvent.create({
        data: { merchantId: m, caseId: id, actorMemberId: actor.memberId, type: "REOPENED" },
      });
      if (c.conversationId && c.category === "AI_HANDOFF") {
        await tx.conversation.updateMany({
          where: { merchantId: m, id: c.conversationId },
          data: { takeover: true },
        });
      }
      return { status: "OPEN" };
    });
  }
}
