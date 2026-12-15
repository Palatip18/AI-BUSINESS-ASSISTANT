import { createHash, randomUUID } from "node:crypto";
import { HttpException, Injectable, Logger } from "@nestjs/common";
import { PrismaService, type TenantTx } from "../database/prisma.service.js";

/** Approved service keys (Design Baseline 1.0.0, Data Dictionary "Dashboard & Observability"). */
export type Service =
  | "FRONTEND"
  | "BACKEND"
  | "POSTGRESQL"
  | "OPENAI"
  | "LINE"
  | "R2"
  | "RAG"
  | "CREDIT_BILLING"
  | "SCHEDULER";

export type Outcome =
  | "SUCCESS"
  | "TERMINAL_FAILURE"
  | "QUEUED"
  | "RUNNING"
  | "POLICY_BLOCKED"
  | "HUMAN_HANDOFF"
  | "UNKNOWN";

export type EvidenceStage =
  "NONE" | "INTERNAL_OPERATION" | "API_RESULT" | "PROVIDER_ACCEPTANCE" | "CUSTOMER_RESPONSE";

export interface OperationSpec {
  /** Verified tenant scope from server-side authorization; null = platform scope. */
  merchantId: string | null;
  service: Service;
  /** Controlled upper-snake type, e.g. ORDER_CONFIRM. */
  type: string;
  /** Stable logical key (e.g. an idempotency key or entity id). Never stored raw: mapped to a UUID. */
  logicalKey?: string;
  stage?: EvidenceStage;
}

/**
 * Controlled reason codes from the error class/status only (never messages or user data). Policy outcomes
 * (insufficient credits, not configured, rate limited) are not system failures (FR-08.12).
 */
export function classify(error: unknown): { outcome: Outcome; reasonCode: string } {
  if (error instanceof HttpException) {
    const status = error.getStatus();
    const map: Record<number, [Outcome, string]> = {
      400: ["TERMINAL_FAILURE", "INVALID_INPUT"],
      401: ["TERMINAL_FAILURE", "NOT_AUTHENTICATED"],
      402: ["POLICY_BLOCKED", "INSUFFICIENT_CREDITS"],
      403: ["TERMINAL_FAILURE", "NOT_AUTHORIZED"],
      404: ["TERMINAL_FAILURE", "NOT_FOUND"],
      409: ["TERMINAL_FAILURE", "CONFLICT"],
      410: ["TERMINAL_FAILURE", "EXPIRED"],
      422: ["POLICY_BLOCKED", "NOT_CONFIGURED"],
      429: ["POLICY_BLOCKED", "RATE_LIMITED"],
      503: ["TERMINAL_FAILURE", "BUSY"],
    };
    const hit = map[status];
    if (hit) return { outcome: hit[0], reasonCode: hit[1] };
    return {
      outcome: "TERMINAL_FAILURE",
      reasonCode: status >= 500 ? "INTERNAL_ERROR" : "REJECTED",
    };
  }
  return { outcome: "TERMINAL_FAILURE", reasonCode: "INTERNAL_ERROR" };
}

/** Deterministic UUID (v8 layout) from a scoped logical key, so retries map to one logical operation. */
export function operationUuid(
  scope: string,
  service: Service,
  type: string,
  logicalKey: string,
): string {
  const h = createHash("sha256").update(`${scope}|${service}|${type}|${logicalKey}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

type HealthSource =
  "PASSIVE" | "INTERNAL_PROBE" | "EXTERNAL_PROBE" | "HEARTBEAT" | "FAULT_INJECTION";

/** Shared operational observations for both dashboards (FR-08.10–13, NFR-06). Best-effort: never breaks callers. */
@Injectable()
export class MetricsService {
  private readonly log = new Logger("Metrics");

  constructor(private readonly prisma: PrismaService) {}

  /** Runs `fn`, then records one observed attempt with outcome, reason code and duration. Rethrows errors. */
  async track<T>(
    spec: OperationSpec,
    fn: () => Promise<T>,
    outcomeOf?: (result: T) => Outcome,
  ): Promise<T> {
    const startedAt = new Date();
    try {
      const result = await fn();
      await this.record(spec, startedAt, outcomeOf ? outcomeOf(result) : "SUCCESS", null);
      return result;
    } catch (error) {
      const { outcome, reasonCode } = classify(error);
      await this.record(spec, startedAt, outcome, reasonCode);
      throw error;
    }
  }

  /** Records a completed observation explicitly (asynchronous work: webhooks, scheduled jobs, provider calls). */
  async record(
    spec: OperationSpec,
    startedAt: Date | null,
    outcome: Outcome,
    reasonCode: string | null,
  ): Promise<void> {
    const scope = spec.merchantId ?? "PLATFORM";
    const operationId = spec.logicalKey
      ? operationUuid(scope, spec.service, spec.type, spec.logicalKey)
      : randomUUID();
    const observedAt = new Date();
    try {
      const write = async (tx: TenantTx) => {
        // Serialize attempts of one logical operation; platform rows are counted in the platform-ops context.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${operationId}))`;
        if (!spec.merchantId)
          await tx.$executeRaw`SELECT set_config('app.platform_ops', 'on', true)`;
        // Attempt 0 is reserved for a policy decision without execution (Data Dictionary).
        let attemptNo = 0;
        if (outcome !== "POLICY_BLOCKED") {
          const last = await tx.operationalAttempt.aggregate({
            where: {
              operationId,
              service: spec.service,
              operationType: spec.type,
              merchantId: spec.merchantId,
            },
            _max: { attemptNo: true },
          });
          attemptNo = (last._max.attemptNo ?? 0) + 1;
        }
        await tx.operationalAttempt.createMany({
          data: {
            merchantId: spec.merchantId,
            scope: spec.merchantId ? "STORE" : "PLATFORM",
            operationId,
            attemptNo,
            service: spec.service,
            operationType: spec.type,
            outcome,
            reasonCode,
            observedAt,
            startedAt,
            durationMs: startedAt ? BigInt(observedAt.getTime() - startedAt.getTime()) : null,
            evidenceStage: spec.stage ?? "API_RESULT",
          },
          // A repeated policy decision for the same logical operation is one observation.
          skipDuplicates: outcome === "POLICY_BLOCKED",
        });
      };
      if (spec.merchantId) await this.prisma.withTenant(spec.merchantId, write);
      else await this.prisma.$transaction(write);
    } catch {
      this.log.warn(`could not record ${spec.type} outcome`);
    }
  }

  /** Records a health observation valid for `validForMs` (stale or missing ⇒ Unknown on the dashboard). */
  async observeHealth(
    service: Service,
    status: "OPERATIONAL" | "DEGRADED" | "DOWN" | "UNKNOWN",
    latencyMs: number | null,
    reasonCode: string | null,
    opts: { source?: HealthSource; validForMs?: number } = {},
  ): Promise<void> {
    const source = opts.source ?? "INTERNAL_PROBE";
    const observedAt = new Date();
    try {
      await this.prisma.serviceHealthObservation.create({
        data: {
          service,
          status,
          observedAt,
          validUntil: new Date(observedAt.getTime() + (opts.validForMs ?? 180_000)),
          latencyMs,
          reasonCode,
          source,
          evidenceMode: source === "FAULT_INJECTION" ? "TEST" : "LIVE",
        },
      });
    } catch {
      this.log.warn(`could not record ${service} health`);
    }
  }
}
