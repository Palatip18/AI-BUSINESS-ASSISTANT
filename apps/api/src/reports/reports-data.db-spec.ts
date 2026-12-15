import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import {
  as,
  ORIGIN,
  ownerWithStore,
  register,
  startApp,
  uniqueEmail,
  type Session,
  type TestContext,
} from "../testing/http.js";

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

type ConfirmedOrder = { id: string; totalMinor: number; number?: string };

describe("reports data", () => {
  let ctx: TestContext;
  let ownerA: Session;
  let ownerB: Session;
  let variantA: string;
  let variantB: string;
  let o1: ConfirmedOrder;
  let o2: ConfirmedOrder;
  let o3: ConfirmedOrder;
  let o4: ConfirmedOrder;
  let report: {
    id: string;
    status: string;
    metrics: Record<string, unknown>;
    fulfillmentSnapshot: {
      readyToShip: Array<{ orderId: string }>;
      picking: Array<{ sku: string; qty: number }>;
      unpaid: Array<{ orderId: string }>;
      missingAddress: Array<{ orderId: string }>;
    };
  };

  const SKU_A = `RA${randomUUID().slice(0, 6).toUpperCase()}`;
  const SKU_B = `RB${randomUUID().slice(0, 6).toUpperCase()}`;

  async function product(s: Session, sku: string, priceMinor: number, stock: number) {
    const p = await as(ctx, s)
      .post("/catalog/products", {
        name: `สินค้า ${sku}`,
        category: "ทดสอบ",
        description: null,
        salesUnit: "ชิ้น",
        variants: [{ sku, label: "มาตรฐาน", priceMinor, initialStock: stock }],
      })
      .expect(201);
    return p.body.variants[0].id as string;
  }

  async function customer(s: Session, name = "ลูกค้า") {
    return (await as(ctx, s).post("/customers", { displayName: name }).expect(201)).body
      .id as string;
  }

  async function draft(
    s: Session,
    customerId: string,
    items: { variantId: string; qty: number }[],
  ) {
    return (await as(ctx, s).post("/orders", { customerId, items }).expect(201)).body;
  }

  const confirm = (
    s: Session,
    o: { id: string; version: number; quote: { summaryHash: string } },
    key = randomUUID(),
  ) =>
    as(ctx, s).post(`/orders/${o.id}/confirm`, {
      version: o.version,
      summaryHash: o.quote.summaryHash,
      idempotencyKey: key,
    });

  function uploadEvidence(s: Session, orderId: string, bytes = PNG) {
    return ctx
      .http()
      .post(`/orders/${orderId}/evidence`)
      .set("Cookie", s.cookie)
      .set("Origin", ORIGIN)
      .set("x-csrf-token", s.csrf)
      .attach("file", bytes, { filename: "slip.png", contentType: "image/png" });
  }

  const verify = (
    s: Session,
    paymentId: string,
    amountMinor: number,
    reference: string,
    decision = "CONFIRM",
    key = randomUUID(),
  ) =>
    as(ctx, s).post(`/payments/${paymentId}/verify`, {
      decision,
      amountMinor,
      reference,
      idempotencyKey: key,
    });

  async function paid(s: Session, o: ConfirmedOrder) {
    const evidence = await uploadEvidence(s, o.id).expect(201);
    const paymentId = evidence.body.paymentId as string;
    await verify(s, paymentId, o.totalMinor, `REF-${randomUUID()}`).expect(200);
  }

  async function address(s: Session, id: string) {
    await as(ctx, s)
      .put(`/orders/${id}/address`, {
        recipientName: "คุณทดสอบ",
        phone: "080-000-0001",
        address: "1 ถนนทดสอบ เขตจำลอง 10000",
      })
      .expect(200);
  }

  async function ship(s: Session, id: string) {
    await as(ctx, s)
      .post(`/orders/${id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH123" })
      .expect(200);
  }

  async function placeOrder(variantId: string, qty: number): Promise<ConfirmedOrder> {
    const customerId = await customer(ownerA);
    const d = await draft(ownerA, customerId, [{ variantId, qty }]);
    const res = await confirm(ownerA, d);
    expect([200, 201]).toContain(res.status);
    return res.body as ConfirmedOrder;
  }

  async function expectState(id: string, state: string) {
    const res = await as(ctx, ownerA).get(`/orders/${id}`).expect(200);
    expect(res.body.number).toBeDefined();
    expect(res.body.state).toBe(state);
  }

  beforeAll(async () => {
    void register;
    ctx = await startApp();

    const a = await ownerWithStore(ctx, uniqueEmail("rd-a"), "ร้านรายงานจริง");
    ownerA = a.session;
    const b = await ownerWithStore(ctx, uniqueEmail("rd-b"), "ร้านรายงานจริง");
    ownerB = b.session;

    await as(ctx, ownerA)
      .put("/store/settings", {
        storeName: "ร้านรายงานจริง",
        holdMinutes: 30,
        salesPolicy: null,
        paymentPolicy: null,
        shippingPolicy: null,
        shippingFeeMinor: 5000,
        freeShippingMinSubtotalMinor: null,
        bankInstruction: "บัญชีจำลอง",
      })
      .expect(200);

    variantA = await product(ownerA, SKU_A, 10000, 10);
    variantB = await product(ownerA, SKU_B, 25000, 10);

    o1 = await placeOrder(variantA, 2);
    await paid(ownerA, o1);
    await address(ownerA, o1.id);
    await expectState(o1.id, "READY_TO_SHIP");
    expect(o1.totalMinor).toBe(25000);

    o2 = await placeOrder(variantB, 1);
    await paid(ownerA, o2);
    await address(ownerA, o2.id);
    await ship(ownerA, o2.id);
    await expectState(o2.id, "SHIPPED");
    expect(o2.totalMinor).toBe(30000);

    o3 = await placeOrder(variantA, 1);
    await expectState(o3.id, "RESERVED_WAITING_PAYMENT");
    expect(o3.totalMinor).toBe(15000);

    o4 = await placeOrder(variantA, 1);
    await paid(ownerA, o4);
    await expectState(o4.id, "PAID_WAITING_ADDRESS");
    expect(o4.totalMinor).toBe(15000);
  });

  it("daily report figures come from real paid orders", async () => {
    const r = await as(ctx, ownerA).post("/store/reports/generate").expect(201);
    report = r.body;
    expect(report.status).toBe("READY");
    expect(report.metrics).toMatchObject({
      confirmedPayments: 3,
      paidOrders: 3,
      itemsSold: 4,
      paidMinor: 70000,
      merchandiseMinor: 55000,
      shippingMinor: 15000,
      unpaidOrders: 1,
      unpaidMinor: 15000,
      shippedOrders: 1,
      readyToShip: 1,
      waitingAddress: 1,
    });
    const metrics = report.metrics as {
      paidMinor: number;
      merchandiseMinor: number;
      shippingMinor: number;
    };
    expect(metrics.merchandiseMinor + metrics.shippingMinor).toBe(metrics.paidMinor);
  });

  it("fulfilment lists are separated and contain no PII", () => {
    const snapshot = report.fulfillmentSnapshot;
    expect(snapshot.readyToShip.map((x) => x.orderId)).toEqual([o1.id]);
    expect(snapshot.picking).toEqual(
      expect.arrayContaining([expect.objectContaining({ sku: SKU_A, qty: 2 })]),
    );
    expect(snapshot.picking.some((p) => p.sku === SKU_B)).toBe(false);
    expect(snapshot.unpaid.map((x) => x.orderId)).toEqual([o3.id]);
    expect(snapshot.missingAddress.map((x) => x.orderId)).toEqual([o4.id]);

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("080-000-0001");
    expect(serialized).not.toContain("ถนนทดสอบ");
    expect(serialized).not.toContain("คุณทดสอบ");
  });

  it("store dashboard agrees with the report", async () => {
    const res = await as(ctx, ownerA).get("/store/dashboard").expect(200);
    const body = res.body;
    expect(body.sales).toMatchObject({
      confirmedPayments: 3,
      paidMinor: 70000,
      merchandiseMinor: 55000,
      shippingMinor: 15000,
    });
    expect(body.unpaidMinor).toBe(15000);
    expect(body.work.readyToShip).toBe(1);
    expect(body.work.waitingAddress).toBe(1);
  });

  it("another store's report is unaffected", async () => {
    const res = await as(ctx, ownerB).post("/store/reports/generate").expect(201);
    expect(res.body.metrics).toMatchObject({
      confirmedPayments: 0,
      paidMinor: 0,
      readyToShip: 0,
    });
    expect(res.body.fulfillmentSnapshot.readyToShip).toEqual([]);
    await as(ctx, ownerB).get(`/store/reports/${report.id}`).expect(404);
  });

  afterAll(async () => {
    await ctx.close();
  });
});
