/**
 * TASK 012 integration tests — dashboards (real DB aggregates, shared operational records) and daily reports
 * (DB figures, MOCK narrative, scheduler, delivery through the MOCK LINE client). No live provider is called.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { LINE_CLIENT, type MockLineClient } from "../line/line-client.js";
import { signLineBody } from "../line/line-signature.js";
import {
  as,
  ownerWithStore,
  PASSWORD,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";
import { ReportsService } from "./reports.service.js";

let ctx: TestContext;
let owner: Session;
let storeId: string;
let staff: Session;
let staffMemberId: string;
let ownerB: Session;
let po: Session;
let ps: Session;
let reports: ReportsService;
let lineMock: MockLineClient;

async function q(merchantId: string, sql: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    return (await ctx.owner.query(sql, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

beforeAll(async () => {
  ctx = await startApp();
  reports = ctx.app.get(ReportsService);
  lineMock = ctx.app.get(LINE_CLIENT);
  ({ session: owner, storeId } = await ownerWithStore(ctx, uniqueEmail("rep-a"), "ร้านรายงาน"));
  ownerB = (await ownerWithStore(ctx, uniqueEmail("rep-b"), "ร้านรายงาน B")).session;
  const staffEmail = uniqueEmail("rep-staff");
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  staff = await register(ctx, staffEmail);
  await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
  staffMemberId = String(
    (
      await q(storeId, "SELECT id FROM merchant_members WHERE merchant_id = $1 AND user_id = $2", [
        storeId,
        staff.userId,
      ])
    )[0]!.id,
  );
  po = await register(ctx, uniqueEmail("rep-po"));
  ps = await register(ctx, uniqueEmail("rep-ps"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER'), ($2, 'PLATFORM_STAFF')",
    [po.userId, ps.userId],
  );
  for (const category of ["LLM_INPUT_TOKENS", "LLM_OUTPUT_TOKENS"]) {
    await as(ctx, po)
      .post("/platform/billing/rates", {
        provider: "mock",
        model: "mock-rule-chat-v1",
        category,
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor: 2,
        effectiveFrom: new Date(Date.now() - 1000).toISOString(),
      })
      .expect((r) => expect([201, 409]).toContain(r.status)); // shared demo rate may already be in force
  }
  // Connect the MOCK LINE OA for delivery tests.
  const bot = `U${randomBytes(16).toString("hex")}`;
  const secret = randomBytes(16).toString("hex");
  const c = await as(ctx, owner)
    .post("/store/line/credentials", {
      channelSecret: secret,
      channelAccessToken: `mock-token:${bot}`,
      currentPassword: PASSWORD,
    })
    .expect(201);
  const raw = Buffer.from(JSON.stringify({ destination: bot, events: [] }));
  await ctx
    .http()
    .post(new URL(c.body.webhookUrl as string).pathname.replace(/^\/api/, ""))
    .set("Content-Type", "application/json")
    .set("x-line-signature", signLineBody(raw, secret))
    .send(raw.toString())
    .expect(200);
});
afterAll(async () => {
  await ctx.close();
});

describe("store dashboard (FR-08.01/11/13)", () => {
  it("shows own-store aggregates; credits only for the Owner, labelled simulated", async () => {
    await as(ctx, owner)
      .post("/store/knowledge", { kind: "FAQ", title: "t", body: "ข้อมูลทดสอบสำหรับแดชบอร์ด" })
      .expect(201);
    const o = (await as(ctx, owner).get("/store/dashboard").expect(200)).body;
    expect(o).toMatchObject({
      sales: { confirmedPayments: 0, paidMinor: 0 },
      unpaidMinor: 0,
      connection: { line: "ACTIVE", aiEnabled: false },
    });
    expect(o.credits.label).toContain("SIMULATED");
    const created = o.performance.byType.find(
      (r: { operationType: string }) => r.operationType === "KNOWLEDGE_CREATE",
    );
    expect(created).toMatchObject({ operations: 1, success: 1, successRate: 1 });
    const s = (await as(ctx, staff).get("/store/dashboard").expect(200)).body;
    expect(s.credits).toBeUndefined();
    expect(s.performance.byType.length).toBe(o.performance.byType.length);
  });

  it("never mixes stores, rejects bad windows and is closed to platform-only users", async () => {
    const b = (await as(ctx, ownerB).get("/store/dashboard").expect(200)).body;
    expect(
      b.performance.byType.find(
        (r: { operationType: string }) => r.operationType === "KNOWLEDGE_CREATE",
      ),
    ).toBeUndefined();
    expect(b.connection.line).toBe("NOT_CONNECTED");
    await as(ctx, owner)
      .get("/store/dashboard?from=2026-01-01T00:00:00Z&to=2025-01-01T00:00:00Z")
      .expect(400);
    await as(ctx, owner)
      .get("/store/dashboard?from=2020-01-01T00:00:00Z&to=2026-12-01T00:00:00Z")
      .expect(400);
    await as(ctx, po).get("/store/dashboard").expect(403);
  });
});

describe("platform dashboard (FR-08.10/12/13)", () => {
  it("shows operations and health for both roles; costs only for the Platform Owner, UNKNOWN never zero", async () => {
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.platform_costs', 'on', true)");
    await ctx.owner.query(
      `INSERT INTO platform_cost_observations (source_type, source_ref, category, granularity, period_start_at, period_end_at, value_status, evidence_mode)
       VALUES ('UNAVAILABLE', $1, 'AI', 'PERIOD', now() - interval '1 day', now(), 'UNKNOWN', 'TEST')`,
      [`test-${randomUUID().slice(0, 8)}`],
    );
    await ctx.owner.query("COMMIT");
    const p = (await as(ctx, po).get("/platform/dashboard").expect(200)).body;
    expect(p.health.map((h: { service: string }) => h.service)).toHaveLength(9);
    expect(p.operations.totals.operations).toBeGreaterThan(0);
    expect(p.perStore.some((r: { merchantId: string }) => r.merchantId === storeId)).toBe(true);
    const unknown = p.costs.groups.find(
      (g: { valueStatus: string }) => g.valueStatus === "UNKNOWN",
    );
    expect(unknown).toMatchObject({ amountMinor: null });
    const s = (await as(ctx, ps).get("/platform/dashboard").expect(200)).body;
    expect(s.costs).toBeUndefined();
    await as(ctx, owner).get("/platform/dashboard").expect(403);
  });
});

describe("daily reports (FR-08.04–09)", () => {
  it("only the Owner configures the schedule; time zone and time are validated", async () => {
    const body = {
      enabled: true,
      deliveryEnabled: true,
      localTime: "00:00",
      timezone: "Asia/Bangkok",
      maxSendsPerRun: 5,
    };
    await as(ctx, staff).put("/store/reports/schedule", body).expect(403);
    await as(ctx, owner)
      .put("/store/reports/schedule", { ...body, timezone: "Mars/Base" })
      .expect(400);
    await as(ctx, owner)
      .put("/store/reports/schedule", { ...body, localTime: "25:00" })
      .expect(400);
    const r = (await as(ctx, owner).put("/store/reports/schedule", body).expect(200)).body;
    expect(r.schedule).toMatchObject({ enabled: true, localTime: "00:00" });
  });

  it("on-demand report: DB figures with interval and cutoff; no AI call while AI is off; one report per minute", async () => {
    const a = (await as(ctx, staff).post("/store/reports/generate").expect(201)).body;
    expect(a).toMatchObject({
      status: "READY",
      narrativeStatus: "SKIPPED_NOT_REQUESTED",
      narrative: null,
    });
    expect(a.metrics).toMatchObject({
      confirmedPayments: 0,
      merchandiseMinor: 0,
      shippingMinor: 0,
      timezone: "Asia/Bangkok",
    });
    expect(new Date(a.windowStartAt).getTime()).toBeLessThan(new Date(a.cutoffAt).getTime());
    expect(a.fulfillmentSnapshot).toMatchObject({
      readyToShip: [],
      picking: [],
      unpaid: [],
      missingAddress: [],
    });
    const b = (await as(ctx, owner).post("/store/reports/generate").expect(201)).body;
    if (b.slotKey === a.slotKey) expect(b.id).toBe(a.id);
    await as(ctx, ownerB).get(`/store/reports/${a.id}`).expect(404);
  });

  it("with AI on and credits, the MOCK narrative is billed and passes number validation", async () => {
    const t = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: 10_000,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await as(ctx, owner).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(200);
    await as(ctx, owner).put("/store/ai", { enabled: true }).expect(200);
    const id = await reports.generate(
      storeId,
      "2026-01-02",
      "Asia/Bangkok",
      `TEST:${randomUUID()}`,
      new Date(),
      { deliver: false, narrative: true },
    );
    const r = (await as(ctx, owner).get(`/store/reports/${id}`).expect(200)).body;
    expect(r).toMatchObject({ status: "READY", narrativeStatus: "GENERATED" });
    expect(r.narrative).toContain("2026-01-02");
    const runs = await q(storeId, "SELECT intent, outcome FROM ai_runs WHERE report_id = $1", [id]);
    expect(runs).toEqual([{ intent: "REPORT_NARRATIVE", outcome: "GENERATED" }]);
    await as(ctx, owner).put("/store/ai", { enabled: false }).expect(200);
  });

  it("a FAILED or abandoned report is reclaimed and regenerated instead of blocking the day", async () => {
    const slot = `TEST:${randomUUID()}`;
    const id = await reports.generate(storeId, "2026-01-04", "Asia/Bangkok", slot, new Date(), {
      deliver: false,
      narrative: false,
    });
    await q(storeId, "UPDATE store_reports SET status = 'FAILED' WHERE id = $1", [id]);
    expect(
      await reports.generate(storeId, "2026-01-04", "Asia/Bangkok", slot, new Date(), {
        deliver: false,
        narrative: false,
      }),
    ).toBe(id);
    await q(
      storeId,
      "UPDATE store_reports SET status = 'GENERATING', lease_until = now() - interval '1 minute' WHERE id = $1",
      [id],
    );
    await reports.generate(storeId, "2026-01-04", "Asia/Bangkok", slot, new Date(), {
      deliver: false,
      narrative: false,
    });
    expect((await q(storeId, "SELECT status FROM store_reports WHERE id = $1", [id]))[0]).toEqual({
      status: "READY",
    });
  });

  it("the scheduler generates one DAILY report per store/date, and records a heartbeat", async () => {
    const before = await q(
      storeId,
      "SELECT count(*)::int AS n FROM store_reports WHERE slot_key = 'DAILY'",
    );
    const first = await reports.tick(new Date());
    expect(first.failed).toBe(0);
    await reports.tick(new Date());
    const after = await q(
      storeId,
      "SELECT count(*)::int AS n FROM store_reports WHERE slot_key = 'DAILY'",
    );
    expect(Number(after[0]!.n) - Number(before[0]!.n)).toBeLessThanOrEqual(1);
    expect(Number(after[0]!.n)).toBeGreaterThanOrEqual(1);
    const hb = await ctx.owner.query(
      "SELECT count(*)::int AS n FROM service_health_observations WHERE service = 'SCHEDULER' AND source = 'HEARTBEAT'",
    );
    expect(hb.rows[0].n).toBeGreaterThan(0);
  });

  it("delivers only to VERIFIED recipients, once per report, never to pending ones", async () => {
    const pendingUser = `U${randomBytes(16).toString("hex")}`;
    const added = await as(ctx, owner)
      .post("/store/reports/recipients", {
        memberId: staffMemberId,
        lineUserId: pendingUser,
        displayLabel: "พนักงาน",
      })
      .expect(201);
    expect(added.body.status).toBe("PENDING");
    const id = await reports.generate(
      storeId,
      "2026-01-03",
      "Asia/Bangkok",
      `TEST:${randomUUID()}`,
      new Date(),
      { deliver: false, narrative: true },
    );
    await reports.deliver(storeId, id);
    expect(lineMock.sent.some((s) => s.to === pendingUser)).toBe(false);

    // Arrange (test only): mark the recipient verified as account linking would (not available in MOCK mode).
    await q(
      storeId,
      `UPDATE report_recipients r SET status = 'VERIFIED', verified_at = now(), consented_at = now(),
         verified_channel_revision = c.active_revision
       FROM sales_channels c WHERE c.id = r.channel_id AND r.id = $1`,
      [added.body.id],
    );
    await reports.deliver(storeId, id);
    await reports.deliver(storeId, id);
    const sent = lineMock.sent.filter((s) => s.to === pendingUser);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.messages[0]!.text).toContain("รายงานประจำวัน 2026-01-03");
    const d = (await as(ctx, owner).get(`/store/reports/${id}`).expect(200)).body.deliveries;
    expect(d).toEqual([expect.objectContaining({ state: "SENT", attemptCount: 1 })]);
    await as(ctx, owner).delete(`/store/reports/recipients/${added.body.id}`).expect(204);
  });
});
