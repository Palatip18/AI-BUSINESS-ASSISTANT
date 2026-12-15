/**
 * Shared operational observations (Design Baseline 1.0.0; FR-08.12, NFR-06): real API operations recorded
 * against the test database in OperationalAttempt and ServiceHealthObservation.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import {
  as,
  ORIGIN,
  ownerWithStore,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";
import { HealthProbeService } from "./health-probe.service.js";
import { MetricsService, operationUuid } from "./metrics.service.js";

let ctx: TestContext;
let ownerA: Session;
let storeA: string;
let storeB: string;

beforeAll(async () => {
  ctx = await startApp();
  ({ session: ownerA, storeId: storeA } = await ownerWithStore(
    ctx,
    uniqueEmail("met-a"),
    "ร้านเมตริก A",
  ));
  ({ storeId: storeB } = await ownerWithStore(ctx, uniqueEmail("met-b"), "ร้านเมตริก B"));
});
afterAll(async () => {
  await ctx.close();
});

interface Row {
  operation_id: string;
  attempt_no: number;
  scope: string;
  service: string;
  outcome: string;
  reason_code: string | null;
  duration_ms: string | null;
  merchant_id: string | null;
  evidence_stage: string;
}

async function attempts(merchantId: string, type: string): Promise<Row[]> {
  await ctx.owner.query("BEGIN");
  await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
  const r = await ctx.owner.query(
    `SELECT operation_id, attempt_no, scope, service, outcome, reason_code, duration_ms, merchant_id, evidence_stage
       FROM operational_attempts WHERE operation_type = $1 ORDER BY observed_at, attempt_no`,
    [type],
  );
  await ctx.owner.query("COMMIT");
  return r.rows as Row[];
}

describe("operational attempts", () => {
  it("records retries as attempts of one server-minted logical operation, scoped to the verified store", async () => {
    const p = await as(ctx, ownerA)
      .post("/catalog/products", {
        name: "เมตริก",
        category: null,
        description: null,
        salesUnit: "ชิ้น",
        variants: [{ sku: "MET-1", label: "x", priceMinor: 100, initialStock: 1 }],
      })
      .expect(201);
    const variantId = p.body.variants[0].id as string;
    const key = `metric-${randomUUID()}`;
    const body = { kind: "RECEIPT", quantity: 2, requestKey: key };
    await as(ctx, ownerA).post(`/catalog/variants/${variantId}/stock`, body).expect(201);
    await as(ctx, ownerA).post(`/catalog/variants/${variantId}/stock`, body).expect(201);
    await as(ctx, ownerA)
      .post(`/catalog/variants/${variantId}/stock`, { ...body, quantity: 3 })
      .expect(409);

    const opId = operationUuid(storeA, "BACKEND", "STOCK_CHANGE", key);
    const rows = (await attempts(storeA, "STOCK_CHANGE")).filter((r) => r.operation_id === opId);
    expect(rows.map((r) => [r.attempt_no, r.outcome, r.reason_code])).toEqual([
      [1, "SUCCESS", null],
      [2, "SUCCESS", null],
      [3, "TERMINAL_FAILURE", "CONFLICT"],
    ]);
    expect(
      rows.every(
        (r) => r.scope === "STORE" && r.merchant_id === storeA && r.evidence_stage === "API_RESULT",
      ),
    ).toBe(true);
    expect(rows.every((r) => Number(r.duration_ms) >= 0)).toBe(true);
  });

  it("records a policy block as attempt 0 (no execution) and keeps it out of failures", async () => {
    const metrics = ctx.app.get(MetricsService);
    const key = randomUUID();
    for (let i = 0; i < 2; i++) {
      await metrics.record(
        { merchantId: storeA, service: "OPENAI", type: "AI_REPLY", logicalKey: key },
        null,
        "POLICY_BLOCKED",
        "INSUFFICIENT_CREDITS",
      );
    }
    const rows = (await attempts(storeA, "AI_REPLY")).filter(
      (r) => r.operation_id === operationUuid(storeA, "OPENAI", "AI_REPLY", key),
    );
    expect(rows.map((r) => [r.attempt_no, r.outcome])).toEqual([[0, "POLICY_BLOCKED"]]);
  });

  it("keeps store rows isolated and platform rows readable only in the platform-ops context", async () => {
    await ctx
      .http()
      .post("/auth/login")
      .set("Origin", ORIGIN)
      .send({ email: uniqueEmail("nobody"), password: "wrong-password-xx" })
      .expect(401);
    expect((await attempts(storeB, "STOCK_CHANGE")).length).toBe(0);
    await ctx.owner.query("BEGIN");
    const hidden = await ctx.owner.query(
      "SELECT count(*)::int AS n FROM operational_attempts WHERE operation_type = 'AUTH_LOGIN'",
    );
    await ctx.owner.query("SELECT set_config('app.platform_ops', 'on', true)");
    const visible = await ctx.owner.query(
      "SELECT scope, outcome, reason_code, merchant_id FROM operational_attempts WHERE operation_type = 'AUTH_LOGIN' ORDER BY observed_at DESC LIMIT 1",
    );
    await ctx.owner.query("COMMIT");
    expect(hidden.rows[0].n).toBe(0);
    expect(visible.rows[0]).toEqual({
      scope: "PLATFORM",
      outcome: "TERMINAL_FAILURE",
      reason_code: "NOT_AUTHENTICATED",
      merchant_id: null,
    });
  });

  it("is append-only and stores no free text", async () => {
    await expect(
      ctx.owner.query(
        "INSERT INTO operational_attempts (scope, operation_id, attempt_no, service, operation_type, outcome, reason_code) VALUES ('PLATFORM', gen_random_uuid(), 1, 'BACKEND', 'T_X', 'TERMINAL_FAILURE', 'contains free text')",
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // A store row cannot claim platform scope (CHECK), even inside that store's context.
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeA]);
    const scopeErr = await ctx.owner
      .query(
        "INSERT INTO operational_attempts (scope, merchant_id, operation_id, attempt_no, service, operation_type, outcome) VALUES ('PLATFORM', $1, gen_random_uuid(), 1, 'BACKEND', 'T_X', 'SUCCESS')",
        [storeA],
      )
      .catch((e: { code?: string }) => e);
    await ctx.owner.query("ROLLBACK");
    expect((scopeErr as { code?: string }).code).toBe("23514");
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.platform_ops', 'on', true)");
    // No UPDATE policy exists: even the schema owner changes zero rows (the append-only trigger is a backstop).
    const upd = await ctx.owner.query("UPDATE operational_attempts SET outcome = 'SUCCESS'");
    await ctx.owner.query("ROLLBACK");
    expect(upd.rowCount).toBe(0);
  });
});

describe("service health observations (AC-35)", () => {
  it("records real PostgreSQL probe and backend heartbeat observations with a validity window", async () => {
    const before = new Date();
    await ctx.app.get(HealthProbeService).probe();
    const rows = await ctx.owner.query(
      `SELECT service, status, source, evidence_mode, latency_ms, valid_until > observed_at AS valid
         FROM service_health_observations WHERE observed_at >= $1 ORDER BY service`,
      [before],
    );
    expect(rows.rows).toEqual([
      expect.objectContaining({
        service: "BACKEND",
        status: "OPERATIONAL",
        source: "HEARTBEAT",
        evidence_mode: "LIVE",
        valid: true,
      }),
      expect.objectContaining({
        service: "POSTGRESQL",
        status: "OPERATIONAL",
        source: "INTERNAL_PROBE",
        evidence_mode: "LIVE",
        valid: true,
      }),
    ]);
  });

  it("labels injected faults as TEST evidence and rejects live-labelled injections", async () => {
    await ctx.app
      .get(MetricsService)
      .observeHealth("OPENAI", "DOWN", null, "FAULT_TIMEOUT", { source: "FAULT_INJECTION" });
    const r = await ctx.owner.query(
      "SELECT source, evidence_mode FROM service_health_observations WHERE service = 'OPENAI' ORDER BY observed_at DESC LIMIT 1",
    );
    expect(r.rows[0]).toEqual({ source: "FAULT_INJECTION", evidence_mode: "TEST" });
    await expect(
      ctx.owner.query(
        "INSERT INTO service_health_observations (service, status, observed_at, valid_until, source, evidence_mode, reason_code) VALUES ('OPENAI', 'DOWN', now(), now() + interval '1 minute', 'FAULT_INJECTION', 'LIVE', 'X')",
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("requires amounts to be absent for UNKNOWN costs and keeps cost evidence Platform Owner–gated", async () => {
    await expect(
      ctx.owner.query(
        "INSERT INTO platform_cost_observations (source_type, source_ref, category, granularity, period_start_at, period_end_at, value_status, evidence_mode) VALUES ('UNAVAILABLE', 'x', 'AI', 'PERIOD', now(), now() + interval '1 day', 'UNKNOWN', 'TEST')",
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.platform_costs', 'on', true)");
    const bad = await ctx.owner
      .query(
        "INSERT INTO platform_cost_observations (source_type, source_ref, category, granularity, period_start_at, period_end_at, value_status, evidence_mode, amount_minor, currency) VALUES ('UNAVAILABLE', 'x', 'AI', 'PERIOD', now(), now() + interval '1 day', 'UNKNOWN', 'TEST', 100, 'USD')",
      )
      .catch((e: { code?: string }) => e);
    await ctx.owner.query("ROLLBACK");
    expect((bad as { code?: string }).code).toBe("23514");
  });
});
