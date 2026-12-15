import { Prisma } from "../generated/prisma/client.js";
import type { TenantTx } from "../database/prisma.service.js";

/**
 * Shared operational metrics for both dashboards (FR-08.10–12, NFR-06), from operational_attempts only.
 * A logical operation is counted once, by its latest observed attempt in the window; attempts are counted
 * separately. Success rate = success / (success + terminal failure) of the same type and scope; null (no data)
 * when the denominator is 0. Policy-blocked, handoff, queued/running and unknown are not system errors.
 * Row visibility is decided by RLS: a store context sees its own rows; the platform-ops context sees all rows.
 */
export interface OpsRow {
  service: string;
  operationType: string;
  operations: number;
  attempts: number;
  success: number;
  terminalFailure: number;
  pending: number;
  policyBlocked: number;
  handoff: number;
  unknown: number;
  successRate: number | null;
  meanMs: number | null;
  p95Ms: number | null;
}

export interface OpsSummary {
  window: { from: string; to: string };
  byType: OpsRow[];
  totals: Omit<OpsRow, "service" | "operationType">;
  reasons: {
    service: string;
    operationType: string;
    outcome: string;
    reasonCode: string;
    operations: number;
  }[];
  daily: { day: string; success: number; terminalFailure: number; other: number }[];
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function opsSummary(
  tx: TenantTx,
  from: Date,
  to: Date,
  opts: { merchantId?: string | null; services?: string[] } = {},
): Promise<OpsSummary> {
  const scope =
    opts.merchantId === undefined
      ? Prisma.empty
      : opts.merchantId === null
        ? Prisma.sql`AND merchant_id IS NULL`
        : Prisma.sql`AND merchant_id = ${opts.merchantId}::uuid`;
  const services = opts.services?.length
    ? Prisma.sql`AND service = ANY(${opts.services}::text[])`
    : Prisma.empty;
  const latest = Prisma.sql`
    SELECT DISTINCT ON (merchant_id, service, operation_type, operation_id)
      merchant_id, service, operation_type, operation_id, outcome, reason_code, duration_ms, observed_at
    FROM operational_attempts
    WHERE observed_at >= ${from} AND observed_at < ${to} ${scope} ${services}
    ORDER BY merchant_id, service, operation_type, operation_id, attempt_no DESC, observation_no DESC, observed_at DESC`;

  const rows = await tx.$queryRaw<Record<string, unknown>[]>`
    WITH latest AS (${latest}),
    attempts AS (
      SELECT service, operation_type, count(*) AS attempts FROM operational_attempts
      WHERE observed_at >= ${from} AND observed_at < ${to} AND outcome <> 'POLICY_BLOCKED' ${scope} ${services}
      GROUP BY 1, 2)
    SELECT l.service, l.operation_type,
      count(*) AS operations,
      coalesce(max(a.attempts), 0) AS attempts,
      count(*) FILTER (WHERE outcome = 'SUCCESS') AS success,
      count(*) FILTER (WHERE outcome = 'TERMINAL_FAILURE') AS terminal_failure,
      count(*) FILTER (WHERE outcome IN ('QUEUED', 'RUNNING')) AS pending,
      count(*) FILTER (WHERE outcome = 'POLICY_BLOCKED') AS policy_blocked,
      count(*) FILTER (WHERE outcome = 'HUMAN_HANDOFF') AS handoff,
      count(*) FILTER (WHERE outcome = 'UNKNOWN') AS unknown,
      avg(duration_ms) FILTER (WHERE duration_ms IS NOT NULL) AS mean_ms,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE duration_ms IS NOT NULL) AS p95_ms
    FROM latest l LEFT JOIN attempts a ON a.service = l.service AND a.operation_type = l.operation_type
    GROUP BY l.service, l.operation_type
    ORDER BY l.service, l.operation_type`;

  const byType: OpsRow[] = rows.map((r) => {
    const success = Number(r.success);
    const failed = Number(r.terminal_failure);
    return {
      service: String(r.service),
      operationType: String(r.operation_type),
      operations: Number(r.operations),
      attempts: Number(r.attempts),
      success,
      terminalFailure: failed,
      pending: Number(r.pending),
      policyBlocked: Number(r.policy_blocked),
      handoff: Number(r.handoff),
      unknown: Number(r.unknown),
      successRate: success + failed > 0 ? success / (success + failed) : null,
      meanMs: num(r.mean_ms) === null ? null : Math.round(Number(r.mean_ms)),
      p95Ms: num(r.p95_ms) === null ? null : Math.round(Number(r.p95_ms)),
    };
  });

  const sum = (k: keyof OpsRow) => byType.reduce((s, r) => s + (r[k] as number), 0);
  const success = sum("success");
  const failed = sum("terminalFailure");

  const reasons = await tx.$queryRaw<Record<string, unknown>[]>`
    WITH latest AS (${latest})
    SELECT service, operation_type, outcome, reason_code, count(*) AS operations FROM latest
    WHERE reason_code IS NOT NULL GROUP BY 1, 2, 3, 4 ORDER BY operations DESC LIMIT 50`;
  const daily = await tx.$queryRaw<Record<string, unknown>[]>`
    WITH latest AS (${latest})
    SELECT to_char(date_trunc('day', observed_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
      count(*) FILTER (WHERE outcome = 'SUCCESS') AS success,
      count(*) FILTER (WHERE outcome = 'TERMINAL_FAILURE') AS terminal_failure,
      count(*) FILTER (WHERE outcome NOT IN ('SUCCESS', 'TERMINAL_FAILURE')) AS other
    FROM latest GROUP BY 1 ORDER BY 1`;

  return {
    window: { from: from.toISOString(), to: to.toISOString() },
    byType,
    totals: {
      operations: sum("operations"),
      attempts: sum("attempts"),
      success,
      terminalFailure: failed,
      pending: sum("pending"),
      policyBlocked: sum("policyBlocked"),
      handoff: sum("handoff"),
      unknown: sum("unknown"),
      successRate: success + failed > 0 ? success / (success + failed) : null,
      meanMs: null, // means/percentiles are not additive across types; see byType
      p95Ms: null,
    },
    reasons: reasons.map((r) => ({
      service: String(r.service),
      operationType: String(r.operation_type),
      outcome: String(r.outcome),
      reasonCode: String(r.reason_code),
      operations: Number(r.operations),
    })),
    daily: daily.map((d) => ({
      day: String(d.day),
      success: Number(d.success),
      terminalFailure: Number(d.terminal_failure),
      other: Number(d.other),
    })),
  };
}

/** Validates a dashboard window: defaults to the last 7 days, at most 92 days, `from` before `to`. */
export function dashboardWindow(fromRaw?: string, toRaw?: string): { from: Date; to: Date } {
  const to = toRaw ? new Date(toRaw) : new Date();
  const from = fromRaw ? new Date(fromRaw) : new Date(to.getTime() - 7 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
    throw new Error("invalid window");
  }
  if (to.getTime() - from.getTime() > 92 * 86_400_000) throw new Error("window too long");
  return { from, to };
}
