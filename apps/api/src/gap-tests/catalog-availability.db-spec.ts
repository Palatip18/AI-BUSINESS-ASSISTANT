/**
 * FR-02.04 catalog availability integration test against the real API + PostgreSQL test DB:
 * on-hand ("unsold") is 10, a reservation of 3 shows reserved 3 / available 7, and cancelling
 * the order releases the hold so available returns to 10.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import {
  as,
  ownerWithStore,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let owner: Session;

beforeAll(async () => {
  ctx = await startApp();
  ({ session: owner } = await ownerWithStore(ctx, uniqueEmail("gap-catalog"), "ร้านสต็อก"));
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านสต็อก",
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

describe("FR-02.04 catalog availability read model", () => {
  it("shows on-hand 10, reserved 3, available 7 while reserved, then available 10 after cancel", async () => {
    const sku = "GAP-AVAIL-01";
    const created = await as(ctx, owner)
      .post("/catalog/products", {
        name: "สินค้าทดสอบสต็อก",
        category: "ทดสอบ",
        description: null,
        salesUnit: "ชิ้น",
        variants: [{ sku, label: "มาตรฐาน", priceMinor: 10000, initialStock: 10 }],
      })
      .expect(201);
    const productId = created.body.id as string;
    const variantId = created.body.variants[0].id as string;
    expect(created.body.variants[0].stock).toEqual({
      unsold: 10,
      reserved: 0,
      available: 10,
      sold: 0,
    });

    const customerId = (
      await as(ctx, owner).post("/customers", { displayName: "ลูกค้าสต็อก" }).expect(201)
    ).body.id as string;
    const draft = (
      await as(ctx, owner)
        .post("/orders", { customerId, items: [{ variantId, qty: 3 }] })
        .expect(201)
    ).body;
    const confirmed = await as(ctx, owner)
      .post(`/orders/${draft.id}/confirm`, {
        version: draft.version,
        summaryHash: draft.quote.summaryHash,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    expect(confirmed.body).toMatchObject({
      state: "RESERVED_WAITING_PAYMENT",
      items: [{ variantId, qty: 3, reservation: { state: "HELD", qty: 3 } }],
    });

    // List read model: on-hand = unsold, reserved 3, available 7.
    const listed = await as(ctx, owner).get(`/catalog/products?search=${sku}`).expect(200);
    expect(listed.body.items[0].variants[0].stock).toEqual({
      unsold: 10,
      reserved: 3,
      available: 7,
    });
    // Detail read model also carries sold count.
    const detail = await as(ctx, owner).get(`/catalog/products/${productId}`).expect(200);
    expect(detail.body.variants[0].stock).toEqual({
      unsold: 10,
      reserved: 3,
      available: 7,
      sold: 0,
    });

    const cancelled = await as(ctx, owner).post(`/orders/${draft.id}/cancel`).expect(200);
    expect(cancelled.body.state).toBe("CANCELLED");
    expect(cancelled.body.items[0].reservation.state).toBe("RELEASED");

    const afterCancelList = await as(ctx, owner)
      .get(`/catalog/products?search=${sku}`)
      .expect(200);
    expect(afterCancelList.body.items[0].variants[0].stock).toEqual({
      unsold: 10,
      reserved: 0,
      available: 10,
    });
    const afterCancelDetail = await as(ctx, owner)
      .get(`/catalog/products/${productId}`)
      .expect(200);
    expect(afterCancelDetail.body.variants[0].stock).toEqual({
      unsold: 10,
      reserved: 0,
      available: 10,
      sold: 0,
    });

    const movements = await as(ctx, owner)
      .get(`/catalog/variants/${variantId}/movements`)
      .expect(200);
    expect(
      (movements.body as Array<{ kind: string }>).map((m) => m.kind),
    ).toEqual(["RELEASE", "RESERVE", "RECEIPT"]);
  });
});
