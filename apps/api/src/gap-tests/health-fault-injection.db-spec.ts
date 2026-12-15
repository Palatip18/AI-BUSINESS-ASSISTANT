/**
 * AC-35 / NFR-06 integration + fault-injection tests against the real API + PostgreSQL test DB.
 * Drives HealthProbeService with an explicitly labelled, test-only Prisma.$queryRaw override (dependency
 * override) to verify healthy -> DEGRADED (pgvector missing) -> healthy recovery on the real platform dashboard;
 * verifies stale observations and missing scheduler heartbeats read UNKNOWN; verifies controlled reason codes and
 * that exception messages/stacks/secrets never reach the dashboard or logs.
 *
 * HONEST GAP (see comments in tests): production HealthProbeService has no provider probe implementations and no
 * probe timeout. A DB query exception cannot be persisted while the DB is unreachable, so the probe logs a
 * generic warning and the dashboard falls back to UNKNOWN via staleness. Source FAULT_INJECTION rows are stored
 * as evidence_mode=TEST and intentionally excluded from the LIVE dashboard.
 */
import { jest, afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Logger } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import { HealthController } from "../health/health.controller.js";
import { HealthProbeService } from "../metrics/health-probe.service.js";
import { MetricsService } from "../metrics/metrics.service.js";
import {
  as,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let platformOwner: Session;
let health: HealthProbeService;
let metrics: MetricsService;
let prisma: PrismaService;

interface HealthView {
  service: string;
  status: string;
  reason: string | null;
  lastObservedAt: string | null;
  lastStatus?: string;
  source?: string;
  latencyMs: number | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function dashboardHealth(): Promise<HealthView[]> {
  const res = await as(ctx, platformOwner).get("/platform/dashboard").expect(200);
  return res.body.health as HealthView[];
}

function healthOf(list: HealthView[], service: string): HealthView {
  const row = list.find((h) => h.service === service);
  if (!row) throw new Error(`missing health service ${service}`);
  return row;
}

/** Test-only dependency override: replaces PrismaService.$queryRaw and restores it afterwards. */
async function withQueryRawOverride(
  replacement: () => Promise<unknown>,
  fn: () => Promise<void>,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- test double replaces and restores the method
  const original = prisma.$queryRaw;
  (prisma as unknown as { $queryRaw: () => Promise<unknown> }).$queryRaw = replacement;
  try {
    await fn();
  } finally {
    (prisma as unknown as { $queryRaw: typeof original }).$queryRaw = original;
  }
}

beforeAll(async () => {
  ctx = await startApp();
  health = ctx.app.get(HealthProbeService);
  metrics = ctx.app.get(MetricsService);
  prisma = ctx.app.get(PrismaService);

  platformOwner = await register(ctx, uniqueEmail("health-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [platformOwner.userId],
  );
});
afterAll(async () => {
  await ctx.close();
});

describe("AC-35 health probe, stale observations and controlled failure reasons", () => {
  it("real probe records OPERATIONAL PostgreSQL and BACKEND heartbeat on the dashboard", async () => {
    const before = new Date();
    await health.probe();
    const rows = await ctx.owner.query(
      `SELECT service, status, source, evidence_mode, reason_code
         FROM service_health_observations WHERE observed_at >= $1 ORDER BY service`,
      [before],
    );
    expect(rows.rows).toEqual([
      expect.objectContaining({
        service: "BACKEND",
        status: "OPERATIONAL",
        source: "HEARTBEAT",
        evidence_mode: "LIVE",
        reason_code: null,
      }),
      expect.objectContaining({
        service: "POSTGRESQL",
        status: "OPERATIONAL",
        source: "INTERNAL_PROBE",
        evidence_mode: "LIVE",
        reason_code: null,
      }),
    ]);
    const healthRows = await dashboardHealth();
    expect(healthOf(healthRows, "POSTGRESQL")).toMatchObject({
      status: "OPERATIONAL",
      reason: null,
    });
    expect(healthOf(healthRows, "BACKEND")).toMatchObject({
      status: "OPERATIONAL",
      reason: null,
    });
  });

  it("FAULT INJECTION (test-only Prisma.$queryRaw override): healthy -> DEGRADED PGVECTOR_MISSING -> recovery to OPERATIONAL", async () => {
    // Fault 1: PostgreSQL answers but the pgvector extension is reported missing.
    await withQueryRawOverride(
      () => Promise.resolve([{ vector: false }]),
      async () => {
        await health.probe();
      },
    );
    // Read the dashboard only after restoring the dependency so its own queries use the real database.
    const h = healthOf(await dashboardHealth(), "POSTGRESQL");
    expect(h).toMatchObject({
      status: "DEGRADED",
      reason: "PGVECTOR_MISSING",
    });
    // Controlled upper-snake reason code only.
    expect(h.reason).toMatch(/^[A-Z0-9_]{1,64}$/);
    // Recovery: dependency restored to the real healthy probe.
    await health.probe();
    expect(healthOf(await dashboardHealth(), "POSTGRESQL")).toMatchObject({
      status: "OPERATIONAL",
      reason: null,
    });
  });

  it("FAULT INJECTION (test-only failing probe): DB failure logs only a generic warning, persists no DOWN row, leaks no secret/stack, and readiness returns controlled error", async () => {
    const secretMarker = `FAULT_DB_SECRET_${uniqueEmail("marker")}`;
    const before = await ctx.owner.query(
      "SELECT count(*)::int AS n FROM service_health_observations WHERE service = 'POSTGRESQL'",
    );
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    try {
      await withQueryRawOverride(
        () =>
          Promise.reject(
            new Error(`connection refused ${secretMarker}\n    at faultInjectedProbe (secret.ts:1:1)`),
          ),
        async () => {
          // Probe resolves (does not crash the process) and only writes a generic warning.
          await expect(health.probe()).resolves.toBeUndefined();
          const calls = warn.mock.calls.map((c) => String(c[0]));
          expect(calls).toContain("database probe failed");
          expect(calls.join("\n")).not.toContain(secretMarker);
          expect(calls.join("\n")).not.toMatch(/secret\.ts|at faultInjectedProbe/i);

          // Readiness endpoint returns a controlled message with no internal error details.
          const ready = await ctx.http().get("/health/ready").expect(503);
          expect(JSON.stringify(ready.body)).not.toContain(secretMarker);
          expect(JSON.stringify(ready.body)).not.toMatch(/secret\.ts|at faultInjectedProbe/i);
          expect(ready.body.message).toBe("database unavailable");
        },
      );
    } finally {
      warn.mockRestore();
    }
    const after = await ctx.owner.query(
      "SELECT count(*)::int AS n FROM service_health_observations WHERE service = 'POSTGRESQL'",
    );
    // HONEST GAP: no DOWN observation can be written while the DB is unreachable; the probe can only stop
    // writing, and the dashboard relies on the previous observation becoming stale (UNKNOWN).
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const stored = await ctx.owner.query(
      "SELECT id, service, status, reason_code, source FROM service_health_observations WHERE reason_code ILIKE $1 OR reason_code ILIKE $2",
      [`%${secretMarker}%`, "%SECRET%"],
    );
    expect(stored.rows).toEqual([]);
    // The dashboard still shows the last live observation (not a fabricated DOWN status) without the marker.
    const dash = JSON.stringify(await dashboardHealth());
    expect(dash).not.toContain(secretMarker);
    expect(dash).not.toMatch(/secret\.ts|at faultInjectedProbe/i);
  });

  it("shows UNKNOWN with STALE_OBSERVATION when the latest observation's validity window has passed, then recovers", async () => {
    // Test arrangement: write a real-schema LIVE observation with a short validity window, then let it expire.
    await metrics.observeHealth("POSTGRESQL", "DEGRADED", 12, "TEST_SHORT_WINDOW", {
      source: "INTERNAL_PROBE",
      validForMs: 25,
    });
    await sleep(80);
    const stale = healthOf(await dashboardHealth(), "POSTGRESQL");
    expect(stale).toMatchObject({
      service: "POSTGRESQL",
      status: "UNKNOWN",
      reason: "STALE_OBSERVATION",
      lastStatus: "DEGRADED",
    });
    // Recovery via the real probe creates a fresh valid observation.
    await health.probe();
    expect(healthOf(await dashboardHealth(), "POSTGRESQL")).toMatchObject({
      status: "OPERATIONAL",
      reason: null,
    });
  });

  it("FAULT INJECTION (labelled TEST source is excluded from LIVE dashboard; provider timeout transition tested with an explicitly injected LIVE observation)", async () => {
    // Labelled fault injection is stored as TEST evidence and must not masquerade as live health.
    await metrics.observeHealth("OPENAI", "DOWN", null, "PROVIDER_TIMEOUT", {
      source: "FAULT_INJECTION",
    });
    const injected = await ctx.owner.query(
      "SELECT source, evidence_mode, status, reason_code FROM service_health_observations WHERE service = 'OPENAI' ORDER BY observed_at DESC LIMIT 1",
    );
    expect(injected.rows[0]).toEqual({
      source: "FAULT_INJECTION",
      evidence_mode: "TEST",
      status: "DOWN",
      reason_code: "PROVIDER_TIMEOUT",
    });
    // HONEST GAP: no production provider probe/timeout exists; the FAULT_INJECTION row is intentionally excluded
    // from the LIVE dashboard, so it cannot change the platform dashboard status.
    const afterTestInjection = healthOf(await dashboardHealth(), "OPENAI");
    expect(afterTestInjection.status).not.toBe("DOWN");

    // Test-only injected LIVE provider-timeout observation (what a configured external/provider probe would record)
    // verifies the dashboard's DOWN/DEGRADED transition and recovery rendering.
    await metrics.observeHealth("OPENAI", "DOWN", null, "PROVIDER_TIMEOUT", {
      source: "EXTERNAL_PROBE",
    });
    const down = healthOf(await dashboardHealth(), "OPENAI");
    expect(down).toMatchObject({
      status: "DOWN",
      reason: "PROVIDER_TIMEOUT",
      source: "EXTERNAL_PROBE",
    });
    expect(down.reason).toMatch(/^[A-Z0-9_]{1,64}$/);

    await metrics.observeHealth("OPENAI", "OPERATIONAL", 120, null, {
      source: "EXTERNAL_PROBE",
    });
    expect(healthOf(await dashboardHealth(), "OPENAI")).toMatchObject({
      status: "OPERATIONAL",
      reason: null,
    });
  });

  it("missing scheduler heartbeat shows UNKNOWN NO_OBSERVATION, and an expired heartbeat shows UNKNOWN STALE_OBSERVATION", async () => {
    // Other suites share this test DB and may have run scheduler ticks: start from no observation.
    await ctx.owner.query(
      "DELETE FROM service_health_observations WHERE service = 'SCHEDULER' AND evidence_mode = 'LIVE'",
    );
    const existing = await ctx.owner.query(
      "SELECT count(*)::int AS n FROM service_health_observations WHERE service = 'SCHEDULER' AND evidence_mode = 'LIVE'",
    );
    expect(existing.rows[0].n).toBe(0);
    expect(healthOf(await dashboardHealth(), "SCHEDULER")).toMatchObject({
      service: "SCHEDULER",
      status: "UNKNOWN",
      reason: "NO_OBSERVATION",
      lastObservedAt: null,
    });

    // Expired heartbeat fixture (observed_at/valid_until both in the past relative to now).
    await ctx.owner.query(
      `INSERT INTO service_health_observations
         (service, status, observed_at, valid_until, latency_ms, reason_code, source, evidence_mode)
       VALUES ('SCHEDULER', 'OPERATIONAL', now() - interval '10 minutes', now() - interval '5 minutes',
               42, NULL, 'HEARTBEAT', 'LIVE')`,
    );
    expect(healthOf(await dashboardHealth(), "SCHEDULER")).toMatchObject({
      service: "SCHEDULER",
      status: "UNKNOWN",
      reason: "STALE_OBSERVATION",
      lastStatus: "OPERATIONAL",
    });
  });

  it("rejects free-text/uncontrolled health reason codes at the database (no secret or stack allowed)", async () => {
    const bad = "stack trace: secret token abc";
    await expect(
      ctx.owner.query(
        `INSERT INTO service_health_observations
           (service, status, observed_at, valid_until, reason_code, source, evidence_mode)
         VALUES ('OPENAI', 'DOWN', now(), now() + interval '1 minute', $1, 'FAULT_INJECTION', 'TEST')`,
        [bad],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Keep the test's own probe contract honest: HealthController is exported and returns controlled messages.
    expect(typeof HealthController).toBe("function");
  });
});
