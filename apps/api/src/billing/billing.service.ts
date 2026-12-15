import { randomBytes } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { PlatformActor, StoreActor } from "../auth/actor.js";
import { audit } from "../common/audit.js";
import { lockPlatformActor, lockStoreActor } from "../common/authority.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { MetricsService } from "../metrics/metrics.service.js";
import { settleTopUp, type RateCategory } from "./credit-engine.js";

const n = (v: bigint) => {
  const x = Number(v);
  if (!Number.isSafeInteger(x)) throw new Error("amount exceeds safe integer range");
  return x;
};

/** All values are SIMULATED credits (Phase 1): not real money (FR-09.01, FR-08.13). */
export const SIMULATION_LABEL = "SIMULATED — demonstration credits, not real money";

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  // ---------------- store side (Store Owner only; SRS §3.2) ----------------

  async wallet(actor: StoreActor) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const w = await tx.creditWallet.findUniqueOrThrow({
        where: { merchantId: actor.merchantId },
      });
      const ai = await tx.merchantSettings.findUniqueOrThrow({
        where: { merchantId: actor.merchantId },
        select: { aiEnabled: true },
      });
      const slip = await tx.serviceEntitlement.findFirst({
        where: { merchantId: actor.merchantId, service: "SLIP_CHECK" },
      });
      return {
        label: SIMULATION_LABEL,
        balanceMinor: n(w.balanceMinor),
        heldMinor: n(w.heldMinor),
        availableMinor: n(w.balanceMinor - w.heldMinor),
        aiEnabled: ai.aiEnabled,
        addons: { slipCheck: slip?.enabled ?? false },
      };
    });
  }

  async ledger(actor: StoreActor, page: number, pageSize: number) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const where = { merchantId: actor.merchantId };
      const [rows, total] = [
        await tx.creditLedger.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            kind: true,
            balanceDelta: true,
            heldDelta: true,
            topupId: true,
            holdId: true,
            usageId: true,
            createdAt: true,
          },
        }),
        await tx.creditLedger.count({ where }),
      ];
      return {
        label: SIMULATION_LABEL,
        items: rows.map((r) => ({
          ...r,
          balanceDelta: n(r.balanceDelta),
          heldDelta: n(r.heldDelta),
        })),
        total,
        page,
        pageSize,
      };
    });
  }

  /** FR-09.07: own-store usage by day and category (tokens/units and charges). */
  async usage(actor: StoreActor, from: Date, to: Date) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const rows = await tx.$queryRaw<
        { day: string; category: string; units: bigint; charge: bigint }[]
      >`
        SELECT to_char(date_trunc('day', u.created_at AT TIME ZONE m.timezone), 'YYYY-MM-DD') AS day,
               l.category, SUM(l.billable_units)::bigint AS units, SUM(l.charge_minor)::bigint AS charge
        FROM usage_records u
        JOIN usage_charge_lines l ON l.merchant_id = u.merchant_id AND l.usage_id = u.id
        JOIN merchants m ON m.id = u.merchant_id
        WHERE u.merchant_id = ${actor.merchantId}::uuid AND u.created_at >= ${from} AND u.created_at < ${to}
        GROUP BY 1, 2 ORDER BY 1, 2`;
      return {
        label: SIMULATION_LABEL,
        items: rows.map((r) => ({
          day: r.day,
          category: r.category,
          units: n(r.units),
          chargeMinor: n(r.charge),
        })),
      };
    });
  }

  /** FR-09.02: published rates shown to the Store Owner before use. */
  async currentRates() {
    const rows = await this.prisma.$queryRaw<
      {
        provider: string;
        model: string;
        category: string;
        version: number;
        unit: string;
        units_per_price: bigint;
        price_minor: bigint;
        effective_from: Date;
      }[]
    >`SELECT provider, model, category, version, unit, units_per_price, price_minor, effective_from FROM service_rates
      WHERE effective_from <= now() AND (effective_to IS NULL OR effective_to > now()) ORDER BY provider, model, category`;
    return {
      label: SIMULATION_LABEL,
      items: rows.map((r) => ({
        provider: r.provider,
        model: r.model,
        category: r.category,
        version: r.version,
        unit: r.unit,
        unitsPerPrice: n(r.units_per_price),
        priceMinor: n(r.price_minor),
        effectiveFrom: r.effective_from,
      })),
    };
  }

  /** Creates a PENDING simulated top-up (no real money; nothing is credited yet). Idempotent by key. */
  async createTopUp(
    actor: StoreActor,
    input: {
      mode: "SIMULATED_TRANSFER" | "SIMULATED_QR";
      amountMinor: number;
      idempotencyKey: string;
      evidenceId: string | null;
    },
  ) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const existing = await tx.creditTopUp.findUnique({
        where: {
          merchantId_idempotencyKey: {
            merchantId: actor.merchantId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing) {
        if (existing.mode !== input.mode || n(existing.amountMinor) !== input.amountMinor) {
          throw new ConflictException("idempotency key reused with a different request");
        }
        return this.topUpView(existing);
      }
      if (input.evidenceId) {
        const ev = await tx.evidenceFile.findFirst({
          where: { merchantId: actor.merchantId, id: input.evidenceId },
        });
        if (!ev) throw new BadRequestException("unknown evidence");
      }
      const wallet = await tx.creditWallet.findUniqueOrThrow({
        where: { merchantId: actor.merchantId },
        select: { id: true },
      });
      const t = await tx.creditTopUp.create({
        data: {
          merchantId: actor.merchantId,
          walletId: wallet.id,
          requestedByMemberId: actor.memberId,
          evidenceId: input.evidenceId,
          mode: input.mode,
          amountMinor: BigInt(input.amountMinor),
          idempotencyKey: input.idempotencyKey,
        },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "credit.topup_request",
        resourceType: "credit_top_up",
        resourceId: t.id,
        outcome: "SUCCESS",
        metadata: { mode: input.mode },
      });
      return this.topUpView(t);
    });
  }

  private topUpView(t: {
    id: string;
    mode: string;
    amountMinor: bigint;
    state: string;
    createdAt: Date;
    reviewedAt: Date | null;
  }) {
    return {
      id: t.id,
      label: SIMULATION_LABEL,
      mode: t.mode,
      amountMinor: n(t.amountMinor),
      state: t.state,
      createdAt: t.createdAt,
      reviewedAt: t.reviewedAt,
      // Non-payable demonstration QR payload: no bank/PromptPay data, cannot be paid by any app.
      ...(t.mode === "SIMULATED_QR" ? { qrPayload: `ABA-SIMULATION-NOT-PAYABLE:${t.id}` } : {}),
    };
  }

  async listTopUps(actor: StoreActor) {
    return this.prisma.withTenant(actor.merchantId, async (tx) =>
      (
        await tx.creditTopUp.findMany({
          where: { merchantId: actor.merchantId },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      ).map((t) => this.topUpView(t)),
    );
  }

  /**
   * Server-side simulated QR provider (FR-09.01 path 2): the server, not the client, decides the outcome and
   * produces the simulated transaction reference; the amount always comes from the stored top-up.
   */
  async simulateQrPayment(actor: StoreActor, topupId: string) {
    return this.metrics.track(
      {
        merchantId: actor.merchantId,
        service: "CREDIT_BILLING",
        type: "TOPUP_SETTLE",
        logicalKey: topupId,
      },
      () =>
        this.prisma.withTenant(actor.merchantId, async (tx) => {
          await lockStoreActor(tx, actor, ["OWNER"]);
          const t = await tx.creditTopUp.findFirst({
            where: { merchantId: actor.merchantId, id: topupId },
            select: { mode: true },
          });
          if (!t) throw new NotFoundException();
          if (t.mode !== "SIMULATED_QR")
            throw new BadRequestException("only simulated QR top-ups settle automatically");
          const result = await settleTopUp(tx, actor.merchantId, topupId, {
            confirmed: true,
            externalRef: `SIMQR-${randomBytes(8).toString("hex").toUpperCase()}`,
            reviewedByRoleId: null,
            actorUserId: null,
          });
          return { result, label: SIMULATION_LABEL };
        }),
    );
  }

  async setSlipCheck(actor: StoreActor, enabled: boolean) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const existing = await tx.serviceEntitlement.findFirst({
        where: { merchantId: actor.merchantId, service: "SLIP_CHECK" },
      });
      if (existing) {
        await tx.serviceEntitlement.update({
          where: { id: existing.id },
          data: { enabled, updatedByMemberId: actor.memberId, updatedAt: new Date() },
        });
      } else {
        await tx.serviceEntitlement.create({
          data: {
            merchantId: actor.merchantId,
            service: "SLIP_CHECK",
            enabled,
            updatedByMemberId: actor.memberId,
          },
        });
      }
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: enabled ? "addon.slip_check_enable" : "addon.slip_check_disable",
        resourceType: "service_entitlement",
        resourceId: null,
        outcome: "SUCCESS",
      });
      return { slipCheck: enabled };
    });
  }

  // ---------------- platform side (Platform Owner) ----------------

  private platformBilling<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_billing', 'on', true)`;
      return fn(tx);
    });
  }

  async pendingTopUps() {
    return this.platformBilling(async (tx) => {
      const rows = await tx.creditTopUp.findMany({
        where: { state: "PENDING", mode: "SIMULATED_TRANSFER" },
        orderBy: { createdAt: "asc" },
        take: 100,
        select: {
          id: true,
          merchantId: true,
          amountMinor: true,
          createdAt: true,
          evidenceId: true,
          merchant: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        storeId: r.merchantId,
        storeName: r.merchant.name,
        amountMinor: n(r.amountMinor),
        hasEvidence: r.evidenceId !== null,
        createdAt: r.createdAt,
        label: SIMULATION_LABEL,
      }));
    });
  }

  /** FR-09.01 path 1: Platform Owner approves/rejects a simulated transfer; settles in that store's context. */
  async reviewTopUp(actor: PlatformActor, topupId: string, approve: boolean) {
    const target = await this.platformBilling((tx) =>
      tx.creditTopUp.findUnique({
        where: { id: topupId },
        select: { merchantId: true, mode: true },
      }),
    );
    if (!target) throw new NotFoundException();
    if (target.mode !== "SIMULATED_TRANSFER")
      throw new BadRequestException("only simulated transfers are reviewed");
    return this.metrics.track(
      {
        merchantId: target.merchantId,
        service: "CREDIT_BILLING",
        type: "TOPUP_SETTLE",
        logicalKey: topupId,
      },
      () =>
        this.prisma.withTenant(target.merchantId, async (tx) => {
          await lockPlatformActor(tx, actor, ["PLATFORM_OWNER"]);
          const result = await settleTopUp(tx, target.merchantId, topupId, {
            confirmed: approve,
            externalRef: approve ? `SIMTR-${randomBytes(8).toString("hex").toUpperCase()}` : null,
            reviewedByRoleId: actor.platformRoleId,
            actorUserId: actor.userId,
          });
          await tx.$executeRaw`SELECT set_config('app.merchant_id', '', true)`;
          await audit(tx, {
            actorUserId: actor.userId,
            actorScope: "PLATFORM",
            action: approve ? "platform.topup_approve" : "platform.topup_reject",
            resourceType: "credit_top_up",
            resourceId: topupId,
            outcome: "SUCCESS",
          });
          return { result, label: SIMULATION_LABEL };
        }),
    );
  }

  /** FR-09.02: publishes a new rate version; the previous open-ended version ends when the new one starts. */
  async publishRate(
    actor: PlatformActor,
    input: {
      provider: string;
      model: string;
      category: RateCategory;
      unit: string;
      unitsPerPrice: number;
      priceMinor: number;
      effectiveFrom: Date;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockPlatformActor(tx, actor, ["PLATFORM_OWNER"]);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${input.provider}/${input.model}/${input.category}`}))`;
      const latest = await tx.serviceRate.findFirst({
        where: { provider: input.provider, model: input.model, category: input.category },
        orderBy: { version: "desc" },
      });
      if (latest && latest.effectiveFrom >= input.effectiveFrom) {
        throw new ConflictException("a new rate must start after the current version");
      }
      if (latest && (latest.effectiveTo === null || latest.effectiveTo > input.effectiveFrom)) {
        await tx.serviceRate.update({
          where: { id: latest.id },
          data: { effectiveTo: input.effectiveFrom },
        });
      }
      const rate = await tx.serviceRate.create({
        data: {
          publishedByRoleId: actor.platformRoleId,
          provider: input.provider,
          model: input.model,
          category: input.category,
          version: (latest?.version ?? 0) + 1,
          unit: input.unit,
          unitsPerPrice: BigInt(input.unitsPerPrice),
          priceMinor: BigInt(input.priceMinor),
          effectiveFrom: input.effectiveFrom,
        },
      });
      await audit(tx, {
        actorUserId: actor.userId,
        actorScope: "PLATFORM",
        action: "platform.rate_publish",
        resourceType: "service_rate",
        resourceId: rate.id,
        outcome: "SUCCESS",
      });
      return { id: rate.id, version: rate.version };
    });
  }

  /** FR-09.07 platform summaries: simulated top-ups and charges per store (no customer data). */
  async platformSummary(from: Date, to: Date) {
    return this.platformBilling(async (tx) => {
      const rows = await tx.$queryRaw<
        { store_id: string; store_name: string; topups: bigint; charges: bigint }[]
      >`
        SELECT m.id AS store_id, m.name AS store_name,
               COALESCE(SUM(l.balance_delta) FILTER (WHERE l.kind = 'TOPUP'), 0)::bigint AS topups,
               COALESCE(-SUM(l.balance_delta) FILTER (WHERE l.kind = 'CHARGE'), 0)::bigint AS charges
        FROM merchants m LEFT JOIN credit_ledger_entries l
          ON l.merchant_id = m.id AND l.created_at >= ${from} AND l.created_at < ${to}
        GROUP BY m.id, m.name ORDER BY m.name`;
      return {
        label: SIMULATION_LABEL,
        items: rows.map((r) => ({
          storeId: r.store_id,
          storeName: r.store_name,
          topupsMinor: n(r.topups),
          chargesMinor: n(r.charges),
        })),
      };
    });
  }
}
