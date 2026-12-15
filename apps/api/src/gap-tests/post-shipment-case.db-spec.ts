/**
 * FR-05.07 post-shipment issue handling integration test against the real API + PostgreSQL test DB.
 * After an order is SHIPPED, opening a support case linked to it leaves order state, shipping
 * record and stock/movements unchanged. Case-to-order linkage is asserted via the API list/order
 * views and directly in support_cases through ctx (tenant-scoped RLS query).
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

let ctx: TestContext;
let owner: Session;
let storeId: string;

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

beforeAll(async () => {
  ctx = await startApp();
  ({ session: owner, storeId } = await ownerWithStore(
    ctx,
    uniqueEmail("gap-postship-owner"),
    "ร้านหลังจัดส่ง",
  ));
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านหลังจัดส่ง",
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

function uploadEvidence(orderId: string) {
  return ctx
    .http()
    .post(`/orders/${orderId}/evidence`)
    .set("Cookie", owner.cookie)
    .set("Origin", ORIGIN)
    .set("x-csrf-token", owner.csrf)
    .attach("file", PNG, { filename: "slip.png", contentType: "image/png" });
}

async function tenantQuery<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    const result = await ctx.owner.query(sql, params);
    await ctx.owner.query("COMMIT");
    return result.rows as T[];
  } catch (err) {
    await ctx.owner.query("ROLLBACK");
    throw err;
  }
}

describe("FR-05.07 support case after shipment", () => {
  it("links an open case to the shipped order without changing order/shipment state or stock", async () => {
    const created = await as(ctx, owner)
      .post("/catalog/products", {
        name: "สินค้าหลังจัดส่ง",
        category: "ทดสอบ",
        description: null,
        salesUnit: "ชิ้น",
        variants: [
          { sku: "GAP-POSTSHIP-01", label: "มาตรฐาน", priceMinor: 10000, initialStock: 10 },
        ],
      })
      .expect(201);
    const productId = created.body.id as string;
    const variantId = created.body.variants[0].id as string;

    const customerId = (
      await as(ctx, owner).post("/customers", { displayName: "ลูกค้าหลังจัดส่ง" }).expect(201)
    ).body.id as string;
    const draft = (
      await as(ctx, owner)
        .post("/orders", { customerId, items: [{ variantId, qty: 2 }] })
        .expect(201)
    ).body;
    const confirmed = await as(ctx, owner)
      .post(`/orders/${draft.id}/confirm`, {
        version: draft.version,
        summaryHash: draft.quote.summaryHash,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    const paymentId = (await uploadEvidence(draft.id).expect(201)).body.paymentId as string;
    await as(ctx, owner)
      .post(`/payments/${paymentId}/verify`, {
        decision: "CONFIRM",
        amountMinor: confirmed.body.totalMinor,
        reference: `REF-${randomUUID()}`,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    await as(ctx, owner)
      .put(`/orders/${draft.id}/address`, {
        recipientName: "คุณทดสอบ",
        phone: "080-000-0002",
        address: "2 ถนนทดสอบ เขตจำลอง กรุงเทพ 10000",
      })
      .expect(200);
    const shipped = await as(ctx, owner)
      .post(`/orders/${draft.id}/ship`, {
        carrier: "ไปรษณีย์ไทย",
        trackingCode: "TH-POSTSHIP-001",
      })
      .expect(200);
    expect(shipped.body.state).toBe("SHIPPED");

    const orderBefore = (await as(ctx, owner).get(`/orders/${draft.id}`).expect(200)).body;
    const productBefore = (await as(ctx, owner).get(`/catalog/products/${productId}`).expect(200))
      .body;
    const stockBefore = productBefore.variants[0].stock as {
      unsold: number;
      reserved: number;
      available: number;
      sold: number;
    };
    expect(stockBefore).toEqual({ unsold: 8, reserved: 0, available: 8, sold: 2 });
    const movementsBefore = (
      await as(ctx, owner).get(`/catalog/variants/${variantId}/movements`).expect(200)
    ).body as unknown[];

    const caseRes = await as(ctx, owner)
      .post("/store/support-cases", {
        customerId,
        conversationId: null,
        orderId: draft.id,
        category: "SHIPPING_ISSUE",
        reason: "Synthetic post-shipment issue",
        customerReported: null,
        verifiedSummary: null,
      })
      .expect(201);
    const opened = caseRes.body as {
      id: string;
      status: string;
      category: string;
      existing: boolean;
    };
    expect(opened).toMatchObject({
      status: "OPEN",
      category: "SHIPPING_ISSUE",
      existing: false,
    });
    expect(opened.id).toEqual(expect.any(String));

    // Case links to the order in the API list view, the order view, and the stored row.
    const listed = await as(ctx, owner)
      .get("/store/support-cases?status=OPEN&category=SHIPPING_ISSUE")
      .expect(200);
    const listedCase = (listed.body.items as Array<{ id: string; orderId: string | null }>).find(
      (c) => c.id === opened.id,
    );
    expect(listedCase).toBeDefined();
    expect(listedCase!.orderId).toBe(draft.id);

    const orderAfter = (await as(ctx, owner).get(`/orders/${draft.id}`).expect(200)).body;
    expect(orderAfter.cases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: opened.id,
          category: "SHIPPING_ISSUE",
          status: "OPEN",
        }),
      ]),
    );

    const rows = await tenantQuery<{
      id: string;
      order_id: string;
      customer_id: string;
      status: string;
    }>("SELECT id, order_id, customer_id, status FROM support_cases WHERE id = $1", [opened.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: opened.id,
      order_id: draft.id,
      customer_id: customerId,
      status: "OPEN",
    });

    // Order status and shipment record are unchanged by opening the case.
    expect(orderAfter.state).toBe("SHIPPED");
    expect(orderAfter.state).toBe(orderBefore.state);
    expect(orderAfter.shipping).toEqual(orderBefore.shipping);
    expect(orderAfter.shipping).toMatchObject({
      carrier: "ไปรษณีย์ไทย",
      trackingCode: "TH-POSTSHIP-001",
      status: "SHIPPED",
      completedAt: null,
    });
    expect(orderAfter.version).toBe(orderBefore.version);
    expect(orderAfter.totalMinor).toBe(orderBefore.totalMinor);
    expect(orderAfter.events).toEqual(orderBefore.events);

    // Stock and stock movements are unchanged by opening the case.
    const productAfter = (await as(ctx, owner).get(`/catalog/products/${productId}`).expect(200))
      .body;
    expect(productAfter.variants[0].stock).toEqual(stockBefore);
    const movementsAfter = (
      await as(ctx, owner).get(`/catalog/variants/${variantId}/movements`).expect(200)
    ).body as unknown[];
    expect(movementsAfter).toHaveLength(movementsBefore.length);
    expect(movementsAfter).toEqual(movementsBefore);
  });
});
