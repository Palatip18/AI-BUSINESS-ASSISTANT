/**
 * TASK 007 integration tests (real API + PostgreSQL test DB): order lifecycle, atomic reservation,
 * idempotency, stale confirmation, expiry release, payment verification, shipping and isolation.
 * Evidence uses the LOCAL object storage adapter (not R2).
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import {
  as,
  ORIGIN,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let owner: Session;
let staff: Session;
let storeId: string;
let ownerB: Session;

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

beforeAll(async () => {
  ctx = await startApp();
  ({ session: owner, storeId } = await ownerWithStore(ctx, uniqueEmail("ord-owner"), "ร้านออเดอร์"));
  const staffEmail = uniqueEmail("ord-staff");
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  staff = await register(ctx, staffEmail);
  await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
  ownerB = (await ownerWithStore(ctx, uniqueEmail("ord-b"), "ร้าน B")).session;
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านออเดอร์",
      holdMinutes: 30,
      salesPolicy: null,
      paymentPolicy: null,
      shippingPolicy: null,
      shippingFeeMinor: 5000,
      freeShippingMinSubtotalMinor: 100000,
      bankInstruction: "บัญชีจำลอง",
    })
    .expect(200);
});
afterAll(async () => {
  await ctx.close();
});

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
  return (await as(ctx, s).post("/customers", { displayName: name }).expect(201)).body.id as string;
}
async function draft(s: Session, customerId: string, items: { variantId: string; qty: number }[]) {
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
const available = async (s: Session, sku: string) =>
  (await as(ctx, s).get(`/catalog/products?search=${sku}`)).body.items[0].variants[0].stock as {
    unsold: number;
    reserved: number;
    available: number;
  };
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

describe("drafts and quotes", () => {
  it("snapshots lines and computes totals from this store's settings (fee, free threshold)", async () => {
    const v = await product(owner, "Q-TEE", 30000, 10);
    const c = await customer(owner);
    const small = await draft(owner, c, [{ variantId: v, qty: 1 }]);
    expect(small.state).toBe("DRAFT");
    expect(small.quote).toMatchObject({
      subtotalMinor: 30000,
      shippingMinor: 5000,
      totalMinor: 35000,
      shippingConfigured: true,
    });
    expect(small.items[0]).toMatchObject({
      sku: "Q-TEE",
      unitPriceMinor: 30000,
      salesUnit: "ชิ้น",
      qty: 1,
    });
    const big = await draft(owner, c, [{ variantId: v, qty: 4 }]);
    expect(big.quote).toMatchObject({
      subtotalMinor: 120000,
      shippingMinor: 0,
      totalMinor: 120000,
    });
    expect((await available(owner, "Q-TEE")).reserved).toBe(0);
  });

  it("refuses to confirm while the store has no shipping configuration", async () => {
    const v = await product(ownerB, "NOSHIP", 1000, 5);
    const o = await draft(ownerB, await customer(ownerB), [{ variantId: v, qty: 1 }]);
    expect(o.quote.shippingConfigured).toBe(false);
    await confirm(ownerB, o).expect(422);
    expect((await available(ownerB, "NOSHIP")).reserved).toBe(0);
  });

  it("rejects unknown, foreign or archived SKUs and duplicate lines", async () => {
    const c = await customer(owner);
    const foreign = await product(ownerB, "FOREIGN", 100, 5);
    await as(ctx, owner)
      .post("/orders", { customerId: c, items: [{ variantId: foreign, qty: 1 }] })
      .expect(400);
    const v = await product(owner, "DUP-LINE", 100, 5);
    await as(ctx, owner)
      .post("/orders", {
        customerId: c,
        items: [
          { variantId: v, qty: 1 },
          { variantId: v, qty: 2 },
        ],
      })
      .expect(400);
    const archivedSku = await product(owner, "ARCHIVED-SKU", 100, 5);
    const archivedProductId = (await as(ctx, owner).get("/catalog/products?search=ARCHIVED-SKU"))
      .body.items[0].id as string;
    await as(ctx, owner).post(`/catalog/products/${archivedProductId}/archive`).expect(201);
    await as(ctx, owner)
      .post("/orders", { customerId: c, items: [{ variantId: archivedSku, qty: 1 }] })
      .expect(400);
    const foreignCustomer = await customer(ownerB);
    await as(ctx, owner)
      .post("/orders", { customerId: foreignCustomer, items: [{ variantId: v, qty: 1 }] })
      .expect(400);
  });
});

describe("confirmation and reservation (AC-03, AC-06, BR-04, BR-09, BR-11)", () => {
  it("reserves all lines atomically, is idempotent per key, and rejects a second confirmation", async () => {
    const a = await product(owner, "ATOM-A", 1000, 5);
    const b = await product(owner, "ATOM-B", 1000, 1);
    const o = await draft(owner, await customer(owner), [
      { variantId: a, qty: 2 },
      { variantId: b, qty: 2 },
    ]);
    await confirm(owner, o).expect(409); // B has only 1: nothing reserved
    expect((await available(owner, "ATOM-A")).reserved).toBe(0);

    const ok = await draft(owner, await customer(owner), [{ variantId: a, qty: 2 }]);
    const key = randomUUID();
    const first = await confirm(owner, ok, key).expect(200);
    expect(first.body.state).toBe("RESERVED_WAITING_PAYMENT");
    expect(first.body.shippingMinor).toBe(5000);
    await confirm(owner, ok, key).expect(200); // same key: replay, no second reservation
    expect((await available(owner, "ATOM-A")).reserved).toBe(2);
    await confirm(owner, ok).expect(409); // new key, order no longer a draft
  });

  it("three customers competing for the last unit: exactly one reservation, stock never negative", async () => {
    const v = await product(owner, "LAST-ONE", 1000, 1);
    const orders = await Promise.all(
      [1, 2, 3].map(async () => draft(owner, await customer(owner), [{ variantId: v, qty: 1 }])),
    );
    const results = await Promise.all(orders.map((o) => confirm(owner, o)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await available(owner, "LAST-ONE")).toEqual({ unsold: 1, reserved: 1, available: 0 });
  });

  it("rejects a stale summary after the price changed or the draft was edited", async () => {
    const v = await product(owner, "STALE", 1000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await as(ctx, owner).patch(`/catalog/variants/${v}`, { priceMinor: 1200 }).expect(200);
    await confirm(owner, o).expect(409);
    const edited = await as(ctx, owner)
      .put(`/orders/${o.id}/items`, { version: o.version, items: [{ variantId: v, qty: 2 }] })
      .expect(200);
    expect(edited.body).toMatchObject({ version: 2, quote: { subtotalMinor: 2400 } });
    await confirm(owner, { ...o, quote: o.quote }).expect(409); // old version + hash
    await confirm(owner, edited.body).expect(200);
  });

  it("keeps confirmed totals when store settings change later (AC-05)", async () => {
    const v = await product(owner, "SNAP", 1000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    const confirmed = await confirm(owner, o).expect(200);
    const settings = (await as(ctx, owner).get("/store/settings")).body;
    const editable = { ...settings };
    delete editable.aiEnabled;
    await as(ctx, owner)
      .put("/store/settings", { ...editable, shippingFeeMinor: 9900 })
      .expect(200);
    const after = await as(ctx, owner).get(`/orders/${o.id}`).expect(200);
    expect(after.body).toMatchObject({
      shippingMinor: 5000,
      totalMinor: confirmed.body.totalMinor,
    });
    await as(ctx, owner)
      .put("/store/settings", { ...editable, shippingFeeMinor: 5000 })
      .expect(200);
  });

  it("validates holdMinutes (5..120) and holds stock for about holdMinutes", async () => {
    const settings = (await as(ctx, owner).get("/store/settings")).body;
    const editable = { ...settings };
    delete editable.aiEnabled;
    await as(ctx, owner)
      .put("/store/settings", { ...editable, holdMinutes: 4 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...editable, holdMinutes: 121 })
      .expect(400);
    const v = await product(owner, "HOLD-MIN", 1000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await confirm(owner, o).expect(200);
    const detail = (await as(ctx, owner).get(`/orders/${o.id}`)).body;
    const expiresAt = new Date(detail.items[0].reservation.expiresAt).getTime();
    expect(Math.abs(expiresAt - (Date.now() + 30 * 60_000))).toBeLessThan(2 * 60_000);
  });
});

describe("cancel and expiry release exactly once (FR-05.04, BR-05)", () => {
  it("cancelling releases the reservation once; repeating is a no-op", async () => {
    const v = await product(owner, "CANCEL", 1000, 3);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 2 }]);
    await confirm(owner, o).expect(200);
    await Promise.all([1, 2, 3].map(() => as(ctx, staff).post(`/orders/${o.id}/cancel`)));
    expect(await available(owner, "CANCEL")).toEqual({ unsold: 3, reserved: 0, available: 3 });
    const detail = await as(ctx, owner).get(`/orders/${o.id}`).expect(200);
    expect(detail.body.state).toBe("CANCELLED");
    expect(detail.body.items[0].reservation.state).toBe("RELEASED");
  });

  it("expired holds are released by reconciliation using database time and stop blocking stock", async () => {
    const v = await product(owner, "EXPIRE", 1000, 1);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await confirm(owner, o).expect(200);
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    await ctx.owner.query(
      `UPDATE stock_reservations SET expires_at = now() - interval '1 minute'
       WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)`,
      [o.id],
    );
    await ctx.owner.query("COMMIT");
    // A new confirmation reconciles first, so the expired hold does not block it.
    const next = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await confirm(owner, next).expect(200);
    expect((await as(ctx, owner).get(`/orders/${o.id}`)).body.state).toBe("EXPIRED");
    expect(await available(owner, "EXPIRE")).toEqual({ unsold: 1, reserved: 1, available: 0 });
    expect((await as(ctx, owner).post("/orders/reconcile-expired").expect(200)).body.released).toBe(
      0,
    );
  });
});

describe("payment verification (AC-07, AC-08, BR-06, FR-06.03/04)", () => {
  async function reservedOrder(sku: string, qty = 1, price = 10000) {
    const v = await product(owner, sku, price, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty }]);
    return (await confirm(owner, o).expect(200)).body as { id: string; totalMinor: number };
  }

  it("evidence is private, type-checked, owner-only, and never marks an order paid by itself", async () => {
    const o = await reservedOrder("EVID");
    await uploadEvidence(staff, o.id, Buffer.from("<svg onload=alert(1)>")).expect(400);
    const up = await uploadEvidence(staff, o.id).expect(201);
    const detail = await as(ctx, owner).get(`/orders/${o.id}`);
    expect(detail.body.state).toBe("RESERVED_WAITING_PAYMENT");
    expect(detail.body.payments).toMatchObject([
      { status: "PENDING_VERIFICATION", amountMinor: null },
    ]);
    const file = await as(ctx, owner).get(`/evidence/${up.body.evidenceId}`).expect(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["cache-control"]).toBe("private, no-store");
    await as(ctx, staff).get(`/evidence/${up.body.evidenceId}`).expect(403);
    await as(ctx, ownerB).get(`/evidence/${up.body.evidenceId}`).expect(404);
    await uploadEvidence(ownerB, o.id).expect(404);
  });

  it("confirms an exact transfer once: SALE movements, stock finalized, idempotent; staff cannot verify", async () => {
    const o = await reservedOrder("PAY-OK", 2);
    const pay = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    await verify(staff, pay, o.totalMinor, "REF-STAFF").expect(403);
    const key = randomUUID();
    const ref = `REF-${randomUUID()}`;
    const res = await verify(owner, pay, o.totalMinor, ref, "CONFIRM", key).expect(200);
    expect(res.body).toEqual({ status: "CONFIRMED", orderState: "PAID_WAITING_ADDRESS" });
    const replay = await verify(owner, pay, o.totalMinor, ref, "CONFIRM", key).expect(200);
    expect(replay.body).toEqual(res.body);
    expect(await available(owner, "PAY-OK")).toEqual({ unsold: 3, reserved: 0, available: 3 });
    const product = (await as(ctx, owner).get("/catalog/products?search=PAY-OK")).body.items[0];
    const detail = await as(ctx, owner).get(`/catalog/products/${product.id}`);
    expect(detail.body.variants[0].stock.sold).toBe(2);
  });

  it("mismatched amount, duplicate reference and late payment are rejected and escalated, never paid", async () => {
    const o1 = await reservedOrder("PAY-MIS");
    const p1 = (await uploadEvidence(owner, o1.id).expect(201)).body.paymentId as string;
    const mismatch = await verify(owner, p1, o1.totalMinor - 1, "REF-MISMATCH").expect(200);
    expect(mismatch.body.status).toBe("REJECTED");
    const d1 = (await as(ctx, owner).get(`/orders/${o1.id}`)).body;
    expect(d1).toMatchObject({ state: "RESERVED_WAITING_PAYMENT", issue: true });
    expect(d1.cases[0]).toMatchObject({ category: "PAYMENT_ISSUE", status: "OPEN" });

    const ref = `REF-${randomUUID()}`;
    const o2 = await reservedOrder("PAY-DUP-1");
    const p2 = (await uploadEvidence(owner, o2.id).expect(201)).body.paymentId as string;
    await verify(owner, p2, o2.totalMinor, ref).expect(200);
    const o3 = await reservedOrder("PAY-DUP-2");
    const p3 = (await uploadEvidence(owner, o3.id).expect(201)).body.paymentId as string;
    expect((await verify(owner, p3, o3.totalMinor, ref).expect(200)).body.status).toBe("REJECTED");
    expect((await as(ctx, owner).get(`/orders/${o3.id}`)).body.state).toBe(
      "RESERVED_WAITING_PAYMENT",
    );

    const o4 = await reservedOrder("PAY-LATE");
    const p4 = (await uploadEvidence(owner, o4.id).expect(201)).body.paymentId as string;
    await as(ctx, owner).post(`/orders/${o4.id}/cancel`).expect(200);
    // Evidence arriving after cancellation is recorded and escalated, not refused.
    await uploadEvidence(owner, o4.id).expect(201);
    const late = await verify(owner, p4, o4.totalMinor, `REF-${randomUUID()}`).expect(200);
    expect(late.body.status).toBe("REJECTED");
    expect((await as(ctx, owner).get(`/orders/${o4.id}`)).body).toMatchObject({
      state: "CANCELLED",
      issue: true,
    });
    await verify(owner, p4, o4.totalMinor, "REF-AGAIN").expect(409); // already decided
  });

  it("normalizes references, rejects a reused key with a changed payload, and hides payment details from staff", async () => {
    const o1 = await reservedOrder("PAY-NORM-1");
    const p1 = (await uploadEvidence(owner, o1.id).expect(201)).body.paymentId as string;
    const key = randomUUID();
    await verify(owner, p1, o1.totalMinor, "abc 123 xyz", "CONFIRM", key).expect(200);
    await verify(owner, p1, o1.totalMinor + 1, "abc 123 xyz", "CONFIRM", key).expect(409);
    const o2 = await reservedOrder("PAY-NORM-2");
    const p2 = (await uploadEvidence(owner, o2.id).expect(201)).body.paymentId as string;
    expect((await verify(owner, p2, o2.totalMinor, "ABC123XYZ").expect(200)).body.status).toBe(
      "REJECTED",
    );
    const asStaff = (await as(ctx, staff).get(`/orders/${o2.id}`)).body;
    expect(asStaff.payments[0]).not.toHaveProperty("amountMinor");
    expect(asStaff.payments[0]).not.toHaveProperty("reference");
    expect(asStaff.cases[0].reason).toBeNull();
    const reject = await as(ctx, owner)
      .post(`/payments/${(await uploadEvidence(owner, o2.id).expect(201)).body.paymentId}/verify`, {
        decision: "REJECT",
        reason: "สลิปไม่ชัด",
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    expect(reject.body.status).toBe("REJECTED");
  });

  it("refuses evidence for unconfirmed orders without leaving a stored object", async () => {
    const v = await product(owner, "EVID-DRAFT", 1000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    const { readdir } = await import("node:fs/promises");
    const dir = `.storage/${storeId}/evidence`;
    const before = await readdir(dir).catch(() => [] as string[]);
    await uploadEvidence(owner, o.id).expect(409);
    expect(await readdir(dir).catch(() => [] as string[])).toHaveLength(before.length);
  });

  it("concurrent verification of the same payment confirms at most once", async () => {
    const o = await reservedOrder("PAY-RACE");
    const p = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    const results = await Promise.all(
      [1, 2, 3].map(() => verify(owner, p, o.totalMinor, `REF-${randomUUID()}`)),
    );
    expect(results.filter((r) => r.status === 200 && r.body.status === "CONFIRMED")).toHaveLength(
      1,
    );
    expect(await available(owner, "PAY-RACE")).toEqual({ unsold: 4, reserved: 0, available: 4 });
  });

  async function expireHold(orderId: string) {
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    await ctx.owner.query(
      `UPDATE stock_reservations SET expires_at = now() - interval '1 minute'
       WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)`,
      [orderId],
    );
    await ctx.owner.query("COMMIT");
  }

  it("payment after the hold expired is rejected, order EXPIRED and escalated", async () => {
    const o = await reservedOrder("PAY-EXPIRED");
    const pay = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    await expireHold(o.id);
    const res = await verify(owner, pay, o.totalMinor, `REF-${randomUUID()}`).expect(200);
    expect(res.body).toMatchObject({ status: "REJECTED" });
    expect((await as(ctx, owner).get(`/orders/${o.id}`)).body).toMatchObject({
      state: "EXPIRED",
      issue: true,
    });
    expect((await available(owner, "PAY-EXPIRED")).reserved).toBe(0);
  });

  it("records one SALE movement per line, none on replay; rejected payment leaves sold unchanged", async () => {
    const v = await product(owner, "LEDGER", 10000, 5);
    const d = await draft(owner, await customer(owner), [{ variantId: v, qty: 2 }]);
    const o = (await confirm(owner, d).expect(200)).body as { id: string; totalMinor: number };
    const pid = (await as(ctx, owner).get("/catalog/products?search=LEDGER")).body.items[0].id;
    const sold = async () =>
      (await as(ctx, owner).get(`/catalog/products/${pid}`)).body.variants[0].stock.sold as number;
    const rejectedPay = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    expect(
      (await verify(owner, rejectedPay, o.totalMinor - 1, `REF-${randomUUID()}`).expect(200)).body
        .status,
    ).toBe("REJECTED");
    expect(await sold()).toBe(0);
    const pay = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    const key = randomUUID();
    const ref = `REF-${randomUUID()}`;
    await verify(owner, pay, o.totalMinor, ref, "CONFIRM", key).expect(200);
    const read = async () =>
      (await as(ctx, owner).get(`/catalog/variants/${v}/movements`).expect(200)).body as {
        kind: string;
        unsoldDelta: number;
        reservedDelta: number;
      }[];
    const after = await read();
    const sales = after.filter((m) => m.kind === "SALE");
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ unsoldDelta: -2, reservedDelta: -2 });
    expect(after.some((m) => m.kind === "RESERVE")).toBe(true);
    await verify(owner, pay, o.totalMinor, ref, "CONFIRM", key).expect(200);
    expect(await read()).toHaveLength(after.length);
    expect(await sold()).toBe(2);
  });
});

describe("address, shipping and completion (AC-09, BR-07)", () => {
  it("ships only paid orders with an address and tracking; completes after shipping", async () => {
    const v = await product(owner, "SHIP", 10000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await confirm(owner, o).expect(200);
    await as(ctx, owner)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH123" })
      .expect(409);
    const pay = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    const total = (await as(ctx, owner).get(`/orders/${o.id}`)).body.totalMinor as number;
    await verify(owner, pay, total, `REF-${randomUUID()}`).expect(200);
    await as(ctx, owner)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH123" })
      .expect(409);
    await as(ctx, staff)
      .put(`/orders/${o.id}/address`, {
        recipientName: "คุณทดสอบ",
        phone: "080-000-0001",
        address: "1 ถนนทดสอบ เขตจำลอง กรุงเทพ 10000",
      })
      .expect(200);
    await as(ctx, staff)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "" })
      .expect(400);
    const shipped = await as(ctx, staff)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH123" })
      .expect(200);
    expect(shipped.body).toMatchObject({
      state: "SHIPPED",
      shipping: { carrier: "ไปรษณีย์ไทย", trackingCode: "TH123" },
    });
    await as(ctx, owner).post(`/orders/${o.id}/cancel`).expect(409);
    const done = await as(ctx, staff).post(`/orders/${o.id}/complete`).expect(200);
    expect(done.body.state).toBe("COMPLETED");
    expect(done.body.events.map((e: { newState: string }) => e.newState)).toEqual([
      "DRAFT",
      "RESERVED_WAITING_PAYMENT",
      "PAID_WAITING_ADDRESS",
      "READY_TO_SHIP",
      "SHIPPED",
      "COMPLETED",
    ]);
  });

  it("refuses shipping without a carrier or while unpaid even with an address", async () => {
    const v = await product(owner, "SHIP-GUARD", 10000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await as(ctx, owner)
      .put(`/orders/${o.id}/address`, {
        recipientName: "คุณทดสอบ",
        phone: "080-000-0003",
        address: "3 ถนนทดสอบ เขตจำลอง กรุงเทพ 10000",
      })
      .expect(200);
    await confirm(owner, {
      ...o,
      quote: (await as(ctx, owner).get(`/orders/${o.id}`)).body.quote,
    }).expect(200);
    await as(ctx, owner)
      .post(`/orders/${o.id}/ship`, { carrier: "", trackingCode: "TH999" })
      .expect(400);
    await as(ctx, owner)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH999" })
      .expect(409);
  });

  it("goes straight to READY_TO_SHIP when the address was collected before payment", async () => {
    const v = await product(owner, "DIRECT", 10000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await as(ctx, owner)
      .put(`/orders/${o.id}/address`, {
        recipientName: "คุณทดสอบ",
        phone: "080-000-0002",
        address: "2 ถนนทดสอบ เขตจำลอง กรุงเทพ 10000",
      })
      .expect(200);
    const confirmed = await confirm(owner, {
      ...o,
      quote: (await as(ctx, owner).get(`/orders/${o.id}`)).body.quote,
    }).expect(200);
    const pay = (await uploadEvidence(owner, o.id).expect(201)).body.paymentId as string;
    const res = await verify(owner, pay, confirmed.body.totalMinor, `REF-${randomUUID()}`).expect(
      200,
    );
    expect(res.body.orderState).toBe("READY_TO_SHIP");
  });
});

describe("isolation", () => {
  it("another store cannot read or act on orders by ID", async () => {
    const v = await product(owner, "ISO", 1000, 5);
    const o = await draft(owner, await customer(owner), [{ variantId: v, qty: 1 }]);
    await as(ctx, ownerB).get(`/orders/${o.id}`).expect(404);
    await confirm(ownerB, o).expect(404);
    await as(ctx, ownerB).post(`/orders/${o.id}/cancel`).expect(404);
    expect(
      (await as(ctx, ownerB).get("/orders")).body.items.every((x: { id: string }) => x.id !== o.id),
    ).toBe(true);
    const none = await register(ctx, uniqueEmail("ord-none"));
    await as(ctx, none).get("/orders").expect(403);
  });
});
