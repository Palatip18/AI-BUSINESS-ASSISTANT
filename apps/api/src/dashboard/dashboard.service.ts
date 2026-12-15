import { BadRequestException, Injectable } from "@nestjs/common";
import type { PlatformActor, StoreActor } from "../auth/actor.js";
import { SIMULATION_LABEL } from "../billing/billing.service.js";
import { PrismaService, type TenantTx } from "../database/prisma.service.js";
import { dashboardWindow, opsSummary } from "./ops-metrics.js";

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const SERVICES = [
  "FRONTEND",
  "BACKEND",
  "POSTGRESQL",
  "OPENAI",
  "LINE",
  "R2",
  "RAG",
  "CREDIT_BILLING",
  "SCHEDULER",
] as const;

function window(from?: string, to?: string) {
  try {
    return dashboardWindow(from, to);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
}

/**
 * Store and Platform dashboards (FR-08.01–03, FR-08.10–13). Every figure is a real database aggregate; nothing is
 * estimated or invented. Store views are tenant-scoped by RLS; the platform view reads only operational records,
 * health and (Platform Owner) cost evidence — never store chats, customers, sales or knowledge.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async store(actor: StoreActor, fromRaw?: string, toRaw?: string) {
    const { from, to } = window(fromRaw, toRaw);
    const m = actor.merchantId;
    return this.prisma.withTenant(m, async (tx) => {
      // Same definition as the daily report: per distinct paid order (no double count for instalments).
      const [sales] = await tx.$queryRaw<Record<string, unknown>[]>`
        WITH pay AS (
          SELECT order_id, count(*) AS payments, sum(amount_minor) AS paid_minor FROM payments
          WHERE merchant_id = ${m}::uuid AND status = 'CONFIRMED' AND confirmed_at >= ${from} AND confirmed_at < ${to}
          GROUP BY order_id)
        SELECT coalesce(sum(pay.payments), 0) AS payments, coalesce(sum(pay.paid_minor), 0) AS paid_minor,
               coalesce(sum(coalesce(o.shipping_minor, 0)), 0) AS shipping_minor,
               coalesce(sum(o.total_minor - coalesce(o.shipping_minor, 0)), 0) AS merchandise_minor
        FROM pay JOIN orders o ON o.merchant_id = ${m}::uuid AND o.id = pay.order_id`;
      const states = await tx.$queryRaw<{ state: string; orders: bigint; total_minor: bigint }[]>`
        SELECT state, count(*) AS orders, coalesce(sum(total_minor), 0) AS total_minor FROM orders
        WHERE merchant_id = ${m}::uuid AND archived_at IS NULL GROUP BY state`;
      const [stock] = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT count(*) AS variants, coalesce(sum(i.unsold_qty), 0) AS unsold, coalesce(sum(i.reserved_qty), 0) AS reserved,
               count(*) FILTER (WHERE i.unsold_qty - i.reserved_qty <= 0) AS out_of_stock
        FROM inventories i JOIN product_variants v ON v.merchant_id = i.merchant_id AND v.id = i.variant_id
        WHERE i.merchant_id = ${m}::uuid AND v.status = 'ACTIVE'`;
      const [work] = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT
          (SELECT count(*) FROM support_cases WHERE merchant_id = ${m}::uuid AND status NOT IN ('RESOLVED', 'CLOSED')) AS open_cases,
          (SELECT count(*) FROM payments WHERE merchant_id = ${m}::uuid AND status = 'PENDING_VERIFICATION') AS payments_to_review,
          (SELECT count(*) FROM conversations WHERE merchant_id = ${m}::uuid AND takeover) AS conversations_in_takeover,
          (SELECT count(*) FROM conversations WHERE merchant_id = ${m}::uuid AND updated_at >= ${from} AND updated_at < ${to}) AS active_conversations,
          (SELECT count(*) FROM messages WHERE merchant_id = ${m}::uuid AND direction = 'INBOUND' AND created_at >= ${from} AND created_at < ${to}) AS inbound_messages,
          (SELECT count(*) FROM messages WHERE merchant_id = ${m}::uuid AND sender_type = 'AI' AND created_at >= ${from} AND created_at < ${to}) AS ai_messages,
          (SELECT count(*) FROM ai_runs WHERE merchant_id = ${m}::uuid AND started_at >= ${from} AND started_at < ${to}) AS ai_runs`;
      const ai = await tx.$queryRaw<{ outcome: string | null; runs: bigint }[]>`
        SELECT outcome, count(*) AS runs FROM ai_runs
        WHERE merchant_id = ${m}::uuid AND started_at >= ${from} AND started_at < ${to} GROUP BY outcome`;
      const tools = await tx.$queryRaw<{ tool_name: string; outcome: string; calls: bigint }[]>`
        SELECT tool_name, outcome, count(*) AS calls FROM ai_tool_traces
        WHERE merchant_id = ${m}::uuid AND created_at >= ${from} AND created_at < ${to} GROUP BY 1, 2 ORDER BY 1, 2`;
      const rag = await tx.$queryRaw<{ outcome: string; calls: bigint }[]>`
        SELECT coalesce(result_refs->>'outcome', 'UNKNOWN') AS outcome, count(*) AS calls FROM ai_tool_traces
        WHERE merchant_id = ${m}::uuid AND tool_name = 'search_knowledge' AND created_at >= ${from} AND created_at < ${to}
        GROUP BY 1`;
      const settings = await tx.merchantSettings.findFirst({
        where: { merchantId: m },
        select: { aiEnabled: true },
      });
      const channel = await tx.salesChannel.findFirst({
        where: { merchantId: m, status: { not: "DISCONNECTED" } },
        orderBy: { configRevision: "desc" },
        select: { status: true },
      });
      const performance = await opsSummary(tx, from, to, { merchantId: m });

      const stateMap = Object.fromEntries(
        states.map((s) => [s.state, { orders: n(s.orders), totalMinor: n(s.total_minor) }]),
      );
      const result = {
        window: { from: from.toISOString(), to: to.toISOString() },
        sales: {
          confirmedPayments: n(sales?.payments),
          paidMinor: n(sales?.paid_minor),
          // Shipping fees of the paid orders are separated from merchandise sales (FR-08.04).
          shippingMinor: n(sales?.shipping_minor),
          merchandiseMinor: n(sales?.merchandise_minor),
        },
        unpaidMinor: stateMap.RESERVED_WAITING_PAYMENT?.totalMinor ?? 0,
        orders: stateMap,
        inventory: {
          activeVariants: n(stock?.variants),
          unsold: n(stock?.unsold),
          reserved: n(stock?.reserved),
          outOfStockVariants: n(stock?.out_of_stock),
        },
        work: {
          openCases: n(work?.open_cases),
          paymentsToReview: n(work?.payments_to_review),
          conversationsInTakeover: n(work?.conversations_in_takeover),
          readyToShip: stateMap.READY_TO_SHIP?.orders ?? 0,
          waitingAddress: stateMap.PAID_WAITING_ADDRESS?.orders ?? 0,
        },
        activity: {
          activeConversations: n(work?.active_conversations),
          inboundMessages: n(work?.inbound_messages),
          aiMessages: n(work?.ai_messages),
          aiRuns: n(work?.ai_runs),
          aiRunOutcomes: Object.fromEntries(ai.map((a) => [a.outcome ?? "RUNNING", n(a.runs)])),
          toolOutcomes: tools.map((t) => ({
            tool: t.tool_name,
            outcome: t.outcome,
            calls: n(t.calls),
          })),
          ragOutcomes: Object.fromEntries(rag.map((r) => [r.outcome, n(r.calls)])),
        },
        connection: {
          aiEnabled: settings?.aiEnabled ?? false,
          line: channel?.status ?? "NOT_CONNECTED",
        },
        performance,
      };
      if (actor.role !== "OWNER") return result;
      return { ...result, credits: await this.storeCredits(tx, m, from, to) };
    });
  }

  /** Store Owner only: simulated credits and own service charges by category (FR-08.13). */
  private async storeCredits(tx: TenantTx, m: string, from: Date, to: Date) {
    const w = await tx.creditWallet.findFirst({
      where: { merchantId: m },
      select: { balanceMinor: true, heldMinor: true },
    });
    const lines = await tx.$queryRaw<{ category: string; units: bigint; charge_minor: bigint }[]>`
      SELECT l.category, coalesce(sum(l.billable_units), 0) AS units, coalesce(sum(l.charge_minor), 0) AS charge_minor
      FROM usage_charge_lines l JOIN usage_records u ON u.merchant_id = l.merchant_id AND u.id = l.usage_id
            WHERE l.merchant_id = ${m}::uuid AND u.created_at >= ${from} AND u.created_at < ${to}
      GROUP BY l.category ORDER BY l.category`;
    return {
      label: SIMULATION_LABEL,
      balanceMinor: n(w?.balanceMinor),
      heldMinor: n(w?.heldMinor),
      availableMinor: n(w?.balanceMinor) - n(w?.heldMinor),
      usageByCategory: lines.map((l) => ({
        category: l.category,
        units: n(l.units),
        chargeMinor: n(l.charge_minor),
      })),
    };
  }

  async platform(actor: PlatformActor, fromRaw?: string, toRaw?: string) {
    const { from, to } = window(fromRaw, toRaw);
    const ops = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_ops', 'on', true)`;
      const all = await opsSummary(tx, from, to);
      const perStore = await tx.$queryRaw<Record<string, unknown>[]>`
        WITH latest AS (
          SELECT DISTINCT ON (merchant_id, service, operation_type, operation_id) merchant_id, outcome
          FROM operational_attempts
          WHERE observed_at >= ${from} AND observed_at < ${to} AND merchant_id IS NOT NULL
          ORDER BY merchant_id, service, operation_type, operation_id, attempt_no DESC, observation_no DESC, observed_at DESC)
        SELECT merchant_id, count(*) AS operations,
          count(*) FILTER (WHERE outcome = 'SUCCESS') AS success,
          count(*) FILTER (WHERE outcome = 'TERMINAL_FAILURE') AS terminal_failure
        FROM latest GROUP BY merchant_id ORDER BY operations DESC LIMIT 100`;
      return { all, perStore };
    });
    // Store names and status only (operational metadata); merchants carry no business records.
    const stores = await this.prisma.merchant.findMany({
      select: { id: true, name: true, status: true },
    });
    const names = new Map(stores.map((s) => [s.id, s.name]));
    const health = await this.health();
    const result = {
      window: { from: from.toISOString(), to: to.toISOString() },
      stores: { total: stores.length, active: stores.filter((s) => s.status === "ACTIVE").length },
      operations: ops.all,
      perStore: ops.perStore.map((r) => {
        const success = n(r.success);
        const failed = n(r.terminal_failure);
        return {
          merchantId: String(r.merchant_id),
          store: names.get(String(r.merchant_id)) ?? null,
          operations: n(r.operations),
          success,
          terminalFailure: failed,
          successRate: success + failed > 0 ? success / (success + failed) : null,
        };
      }),
      health,
    };
    if (actor.role !== "PLATFORM_OWNER") return result;
    return { ...result, costs: await this.costs(from, to) };
  }

  /** Latest LIVE observation per service; missing or expired ⇒ UNKNOWN (never assumed healthy). */
  private async health() {
    const rows = await this.prisma.$queryRaw<
      {
        service: string;
        status: string;
        observed_at: Date;
        valid_until: Date;
        latency_ms: number | null;
        reason_code: string | null;
        source: string;
      }[]
    >`
      SELECT DISTINCT ON (service) service, status, observed_at, valid_until, latency_ms, reason_code, source
      FROM service_health_observations WHERE evidence_mode = 'LIVE'
      ORDER BY service, observed_at DESC, id DESC`;
    const by = new Map(rows.map((r) => [r.service, r]));
    const now = Date.now();
    return SERVICES.map((service) => {
      const r = by.get(service);
      if (!r)
        return {
          service,
          status: "UNKNOWN",
          reason: "NO_OBSERVATION",
          lastObservedAt: null,
          latencyMs: null,
        };
      const stale = r.valid_until.getTime() <= now;
      return {
        service,
        status: stale ? "UNKNOWN" : r.status,
        reason: stale ? "STALE_OBSERVATION" : r.reason_code,
        lastObservedAt: r.observed_at.toISOString(),
        lastStatus: r.status,
        latencyMs: r.latency_ms,
        source: r.source,
      };
    });
  }

  /**
   * Platform Owner costs (FR-08.13): grouped by category, currency and value status; UNKNOWN is never zero and
   * currencies are never combined. Simulated store credits are reported separately (platform/billing/summary).
   */
  private async costs(from: Date, to: Date) {
    const rows = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_costs', 'on', true)`;
      return tx.$queryRaw<
        {
          category: string;
          currency: string | null;
          value_status: string;
          evidence_mode: string;
          observations: bigint;
          amount_minor: bigint | null;
        }[]
      >`
        SELECT category, currency, value_status, evidence_mode, count(*) AS observations,
               sum(amount_minor) AS amount_minor
        FROM platform_cost_observations
        WHERE period_start_at < ${to} AND period_end_at > ${from}
        GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`;
    });
    return {
      note: "Internal platform costs from recorded evidence only. UNKNOWN means no evidence, not zero. Simulated store credits are separate.",
      groups: rows.map((r) => ({
        category: r.category,
        currency: r.currency,
        valueStatus: r.value_status,
        evidenceMode: r.evidence_mode,
        observations: n(r.observations),
        amountMinor:
          r.value_status === "UNKNOWN"
            ? null
            : r.amount_minor === null
              ? null
              : Number(r.amount_minor),
      })),
    };
  }
}
