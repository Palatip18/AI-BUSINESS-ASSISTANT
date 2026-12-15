/**
 * AC-27 / FR-08.07 integration test against the real API + PostgreSQL test DB (MOCK LINE, MOCK LLM, no live
 * provider). Two stores have different time zones and local report times; the real ReportsService.tick(now) is
 * invoked at a controlled clock. Asserts each store's DAILY report is generated once at its own local time,
 * re-running the tick creates no duplicate reports/AI charges/deliveries, and a prior-day READY_TO_SHIP backlog
 * appears in the next day's report with SKU picking quantities and no customer PII. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { LINE_CLIENT, type MockLineClient } from "../line/line-client.js";
import { signLineBody } from "../line/line-signature.js";
import { ReportsService } from "../reports/reports.service.js";
import {
  as,
  ORIGIN,
  ownerWithStore,
  PASSWORD,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let reports: ReportsService;
let lineMock: MockLineClient;

let ownerA: Session;
let storeA: string;
let ownerB: Session;
let storeB: string;

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

const recipientA = `U${randomBytes(16).toString("hex")}`;
const recipientB = `U${randomBytes(16).toString("hex")}`;
const SKU_BACKLOG = `BACKLOG-${randomUUID().slice(0, 6).toUpperCase()}`;
const PII_MARKER = randomUUID().slice(0, 8);
const PII_NAME = `PII-Customer-${PII_MARKER}`;
const PII_RECIPIENT = `PII-Recipient-${PII_MARKER}`;
const PII_PHONE = "080-999-8877";
const PII_ADDRESS = `PII-Address-${PII_MARKER} ถนนลับสุดยอด`;

const BUSINESS_DATE = "2027-03-09";
// Controlled clock instants (UTC):
const T_NONE_DUE = new Date("2027-03-10T00:30:00Z"); // Bangkok 07:30, London 00:30
const T_A_DUE = new Date("2027-03-10T01:05:00Z"); // Bangkok 08:05, London 01:05
const T_B_DUE = new Date("2027-03-10T09:05:00Z"); // Bangkok 16:05, London 09:05

async function q(merchantId: string, sql: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    return (await ctx.owner.query(sql, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

function webhookPath(url: string) {
  return new URL(url).pathname.replace(/^\/api/, "");
}

async function connectLine(owner: Session) {
  const bot = `U${randomBytes(16).toString("hex")}`;
  const secret = randomBytes(16).toString("hex");
  const connected = await as(ctx, owner)
    .post("/store/line/credentials", {
      channelSecret: secret,
      channelAccessToken: `mock-token:${bot}`,
      currentPassword: PASSWORD,
    })
    .expect(201);
  const raw = Buffer.from(JSON.stringify({ destination: bot, events: [] }));
  await ctx
    .http()
    .post(webhookPath(String(connected.body.webhookUrl)))
    .set("Content-Type", "application/json")
    .set("x-line-signature", signLineBody(raw, secret))
    .send(raw.toString())
    .expect(200);
}

async function addVerifiedRecipient(owner: Session, storeId: string, lineUserId: string) {
  const memberRows = await q(
    storeId,
    "SELECT id FROM merchant_members WHERE merchant_id = $1 AND user_id = $2",
    [storeId, owner.userId],
  );
  const memberId = String(memberRows[0]!.id);
  const added = await as(ctx, owner)
    .post("/store/reports/recipients", {
      memberId,
      lineUserId,
      displayLabel: "เจ้าของร้าน",
    })
    .expect(201);
  // Arrange (test only): mark verified as LINE account linking would; linking is not available in MOCK mode.
  await q(
    storeId,
    `UPDATE report_recipients r SET status = 'VERIFIED', verified_at = now(), consented_at = now(),
       verified_channel_revision = c.active_revision
     FROM sales_channels c WHERE c.id = r.channel_id AND r.id = $1`,
    [String(added.body.id)],
  );
}

async function topupAndEnableAi(owner: Session) {
  const t = await as(ctx, owner)
    .post("/wallet/topups", {
      mode: "SIMULATED_QR",
      amountMinor: 100_000,
      idempotencyKey: randomUUID(),
    })
    .expect(201);
  await as(ctx, owner)
    .post(`/wallet/topups/${String(t.body.id)}/simulate-qr-payment`)
    .expect(200);
  await as(ctx, owner).put("/store/ai", { enabled: true }).expect(200);
}

async function snapshot(storeId: string) {
  const [row] = await q(
    storeId,
    `SELECT
       (SELECT count(*) FROM store_reports WHERE slot_key = 'DAILY')::int AS reports,
       (SELECT count(*) FROM ai_runs WHERE intent = 'REPORT_NARRATIVE')::int AS narrative_runs,
       (SELECT count(*) FROM usage_records)::int AS usages,
       (SELECT count(*) FROM usage_charge_lines)::int AS charge_lines,
       (SELECT coalesce(sum(charge_minor), 0) FROM usage_charge_lines)::bigint AS charge_minor,
       (SELECT count(*) FROM credit_ledger_entries WHERE kind = 'CHARGE')::int AS charge_ledger,
       (SELECT count(*) FROM report_deliveries)::int AS deliveries,
       (SELECT coalesce(sum(attempt_count), 0) FROM report_deliveries)::int AS delivery_attempts`,
  );
  return row!;
}

async function createPriorDayBacklog(owner: Session, storeId: string) {
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านกำหนดการ報告 A",
      holdMinutes: 30,
      salesPolicy: null,
      paymentPolicy: null,
      shippingPolicy: null,
      shippingFeeMinor: 0,
      freeShippingMinSubtotalMinor: null,
      bankInstruction: "บัญชีจำลองสำหรับทดสอบเท่านั้น",
    })
    .expect(200);

  const product = await as(ctx, owner)
    .post("/catalog/products", {
      name: "สินค้าค้างส่งจากเมื่อวาน",
      category: "ทดสอบ",
      description: null,
      salesUnit: "ชิ้น",
      variants: [
        {
          sku: SKU_BACKLOG,
          label: "มาตรฐาน",
          priceMinor: 10_000,
          initialStock: 20,
        },
      ],
    })
    .expect(201);
  const variantId = String(product.body.variants[0].id);

  const orderIds: string[] = [];
  const quantities = [2, 3];
  for (const qty of quantities) {
    const customer = await as(ctx, owner)
      .post("/customers", { displayName: PII_NAME })
      .expect(201);
    const draft = await as(ctx, owner)
      .post("/orders", {
        customerId: String(customer.body.id),
        items: [{ variantId, qty }],
      })
      .expect(201);
    const confirmed = await as(ctx, owner)
      .post(`/orders/${String(draft.body.id)}/confirm`, {
        version: draft.body.version,
        summaryHash: draft.body.quote.summaryHash,
        idempotencyKey: randomUUID(),
      });
    expect([200, 201]).toContain(confirmed.status);
    const orderId = String(draft.body.id);
    const totalMinor = Number(confirmed.body.totalMinor);

    const evidence = await ctx
      .http()
      .post(`/orders/${orderId}/evidence`)
      .set("Cookie", owner.cookie)
      .set("Origin", ORIGIN)
      .set("x-csrf-token", owner.csrf)
      .attach("file", PNG, { filename: "slip.png", contentType: "image/png" })
      .expect(201);
    await as(ctx, owner)
      .post(`/payments/${String(evidence.body.paymentId)}/verify`, {
        decision: "CONFIRM",
        amountMinor: totalMinor,
        reference: `REF-${randomUUID()}`,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    await as(ctx, owner)
      .put(`/orders/${orderId}/address`, {
        recipientName: PII_RECIPIENT,
        phone: PII_PHONE,
        address: PII_ADDRESS,
      })
      .expect(200);
    const detail = await as(ctx, owner).get(`/orders/${orderId}`).expect(200);
    expect(detail.body.state).toBe("READY_TO_SHIP");
    orderIds.push(orderId);
  }

  // Arrange (test only): the backlog orders were created on the previous business day (2027-03-09) and remain
  // READY_TO_SHIP at the next morning's scheduled report run (2027-03-10).
  await q(storeId, "UPDATE orders SET created_at = $1::timestamptz WHERE id = ANY($2::uuid[])", [
    "2027-03-09T03:00:00Z",
    orderIds,
  ]);
  return { orderIds, sku: SKU_BACKLOG, expectedQty: 2 + 3 };
}

beforeAll(async () => {
  ctx = await startApp();
  reports = ctx.app.get(ReportsService);
  lineMock = ctx.app.get(LINE_CLIENT);

  ({ session: ownerA, storeId: storeA } = await ownerWithStore(
    ctx,
    uniqueEmail("sched-a"),
    "ร้านกำหนดการ報告 A",
  ));
  ({ session: ownerB, storeId: storeB } = await ownerWithStore(
    ctx,
    uniqueEmail("sched-b"),
    "ร้านกำหนดการ報告 B",
  ));

  // Demo provider rates for the MOCK narrative (Platform Owner); an existing rate from another test file is fine.
  const po = await register(ctx, uniqueEmail("sched-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [po.userId],
  );
  for (const category of ["LLM_INPUT_TOKENS", "LLM_OUTPUT_TOKENS"]) {
    const res = await as(ctx, po).post("/platform/billing/rates", {
      provider: "mock",
      model: "mock-rule-chat-v1",
      category,
      unit: "token",
      unitsPerPrice: 1000,
      priceMinor: 2,
      effectiveFrom: new Date(Date.now() - 1000).toISOString(),
    });
    expect([201, 409]).toContain(res.status);
  }

  await connectLine(ownerA);
  await connectLine(ownerB);
  await addVerifiedRecipient(ownerA, storeA, recipientA);
  await addVerifiedRecipient(ownerB, storeB, recipientB);
  await topupAndEnableAi(ownerA);
  await topupAndEnableAi(ownerB);

  await as(ctx, ownerA)
    .put("/store/reports/schedule", {
      enabled: true,
      deliveryEnabled: true,
      localTime: "08:00",
      timezone: "Asia/Bangkok",
      maxSendsPerRun: 5,
    })
    .expect(200);
  await as(ctx, ownerB)
    .put("/store/reports/schedule", {
      enabled: true,
      deliveryEnabled: true,
      localTime: "09:00",
      timezone: "Europe/London",
      maxSendsPerRun: 5,
    })
    .expect(200);
});
afterAll(async () => {
  await ctx.close();
});

describe("AC-27 two-store scheduler with different time zones/report times and prior-day backlog", () => {
  it("generates each store's DAILY report once at its own local scheduled time and dedupes reports/charges/deliveries on re-run", async () => {
    const backlog = await createPriorDayBacklog(ownerA, storeA);

    // Before either store's local report time: neither store has a DAILY report.
    await reports.tick(T_NONE_DUE);
    expect(
      (await q(storeA, "SELECT id FROM store_reports WHERE slot_key = 'DAILY'")) as unknown[],
    ).toHaveLength(0);
    expect(
      (await q(storeB, "SELECT id FROM store_reports WHERE slot_key = 'DAILY'")) as unknown[],
    ).toHaveLength(0);

    // First tick at 01:05Z = 08:05 Bangkok (store A due) = 01:05 London (store B not due).
    await reports.tick(T_A_DUE);
    const reportsA1 = await q(
      storeA,
      `SELECT id, business_date::text AS business_date, slot_key, timezone_snapshot, status,
              narrative_status, window_start_at, cutoff_at, metrics, fulfillment_snapshot, narrative
         FROM store_reports WHERE slot_key = 'DAILY'`,
    );
    expect(reportsA1).toHaveLength(1);
    expect(
      (await q(storeB, "SELECT id FROM store_reports WHERE slot_key = 'DAILY'")) as unknown[],
    ).toHaveLength(0);
    const snapA1 = await snapshot(storeA);
    const snapB0 = await snapshot(storeB);
    expect(snapA1.reports).toBe(1);
    expect(snapA1.narrative_runs).toBe(1);
    expect(Number(snapA1.charge_minor)).toBeGreaterThan(0);
    expect(snapA1.charge_ledger).toBeGreaterThan(0);
    expect(snapA1.deliveries).toBe(1);
    expect(snapA1.delivery_attempts).toBe(1);
    expect(snapB0.reports).toBe(0);

    // Re-running the same tick creates no duplicate report, AI charge or delivery for store A.
    await reports.tick(T_A_DUE);
    expect(await snapshot(storeA)).toEqual(snapA1);
    expect(
      (await q(storeA, "SELECT id FROM store_reports WHERE slot_key = 'DAILY'")) as unknown[],
    ).toHaveLength(1);

    // Next tick at 09:05Z = 16:05 Bangkok (store A already done) = 09:05 London (store B due).
    await reports.tick(T_B_DUE);
    const snapA2 = await snapshot(storeA);
    const snapB1 = await snapshot(storeB);
    expect(snapA2).toEqual(snapA1);
    expect(snapB1.reports).toBe(1);
    expect(snapB1.narrative_runs).toBe(1);
    expect(Number(snapB1.charge_minor)).toBeGreaterThan(0);
    expect(snapB1.charge_ledger).toBeGreaterThan(0);
    expect(snapB1.deliveries).toBe(1);
    expect(snapB1.delivery_attempts).toBe(1);

    // Re-running at store B's due time creates no duplicate report/charge/delivery for either store.
    await reports.tick(T_B_DUE);
    expect(await snapshot(storeA)).toEqual(snapA1);
    expect(await snapshot(storeB)).toEqual(snapB1);

    const reportsB = await q(
      storeB,
      `SELECT id, business_date::text AS business_date, slot_key, timezone_snapshot, status,
              narrative_status, window_start_at, cutoff_at, metrics, fulfillment_snapshot, narrative
         FROM store_reports WHERE slot_key = 'DAILY'`,
    );
    expect(reportsB).toHaveLength(1);

    // Store A's report uses Bangkok's previous business date/window; store B's uses London's window.
    const reportA = reportsA1[0]!;
    const reportB = reportsB[0]!;
    expect(reportA).toMatchObject({
      business_date: BUSINESS_DATE,
      slot_key: "DAILY",
      timezone_snapshot: "Asia/Bangkok",
      status: "READY",
      narrative_status: "GENERATED",
    });
    expect(reportB).toMatchObject({
      business_date: BUSINESS_DATE,
      slot_key: "DAILY",
      timezone_snapshot: "Europe/London",
      status: "READY",
      narrative_status: "GENERATED",
    });
    expect(new Date(reportA.cutoff_at as Date).toISOString()).toBe("2027-03-09T17:00:00.000Z");
    expect(new Date(reportA.window_start_at as Date).toISOString()).toBe(
      "2027-03-08T17:00:00.000Z",
    );
    expect(new Date(reportB.cutoff_at as Date).toISOString()).toBe("2027-03-10T00:00:00.000Z");
    expect(new Date(reportB.window_start_at as Date).toISOString()).toBe(
      "2027-03-09T00:00:00.000Z",
    );

    // Prior-day READY_TO_SHIP backlog appears in the next day's report with aggregated SKU picking quantities.
    const parsed = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
    const metricsA = parsed(reportA.metrics) as Record<string, unknown>;
    const fulfillmentA = parsed(reportA.fulfillment_snapshot) as {
      readyToShip: { orderId: string; number: string }[];
      picking: { sku: string; name: string; qty: number }[];
      unpaid: unknown[];
      missingAddress: unknown[];
    };
    expect(metricsA).toMatchObject({
      businessDate: BUSINESS_DATE,
      timezone: "Asia/Bangkok",
      readyToShip: 2,
    });
    expect(fulfillmentA.readyToShip.map((o) => o.orderId).sort()).toEqual([...backlog.orderIds].sort());
    expect(fulfillmentA.picking).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sku: backlog.sku, qty: backlog.expectedQty }),
      ]),
    );

    // No customer PII leaks into the stored report, narrative or delivered LINE message.
    const serializedReport = JSON.stringify({
      metrics: reportA.metrics,
      fulfillment: reportA.fulfillment_snapshot,
      narrative: reportA.narrative,
    });
    for (const pii of [PII_NAME, PII_RECIPIENT, PII_PHONE, PII_ADDRESS]) {
      expect(serializedReport).not.toContain(pii);
    }

    const sentA = lineMock.sent.filter((m) => m.to === recipientA);
    const sentB = lineMock.sent.filter((m) => m.to === recipientB);
    expect(sentA).toHaveLength(1);
    expect(sentB).toHaveLength(1);
    expect(sentA[0]!.messages[0]!.text).toContain(`รายงานประจำวัน ${BUSINESS_DATE}`);
    expect(sentA[0]!.messages[0]!.text).toContain("พร้อมจัดส่ง 2");
    expect(sentB[0]!.messages[0]!.text).toContain(`รายงานประจำวัน ${BUSINESS_DATE}`);
    for (const pii of [PII_NAME, PII_RECIPIENT, PII_PHONE, PII_ADDRESS]) {
      expect(sentA[0]!.messages[0]!.text).not.toContain(pii);
    }
  });
});
