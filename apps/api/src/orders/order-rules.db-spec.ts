/**
 * Order rule integration tests against the real API + PostgreSQL test DB:
 * BR-07 (no invalid state jumps) and FR-05.03 (lines are frozen once reserved).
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
  ({ session: owner } = await ownerWithStore(ctx, uniqueEmail("rules-owner"), "ร้านกฎออเดอร์"));
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านกฎออเดอร์",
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

async function product(sku: string, priceMinor: number, stock: number) {
  const p = await as(ctx, owner)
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

async function customer(name = "ลูกค้า") {
  return (await as(ctx, owner).post("/customers", { displayName: name }).expect(201)).body.id as string;
}

async function draft(customerId: string, items: { variantId: string; qty: number }[]) {
  return (await as(ctx, owner).post("/orders", { customerId, items }).expect(201)).body;
}

function confirm(o: { id: string; version: number; quote: { summaryHash: string } }) {
  return as(ctx, owner).post(`/orders/${o.id}/confirm`, {
    version: o.version,
    summaryHash: o.quote.summaryHash,
    idempotencyKey: randomUUID(),
  });
}

const available = async (sku: string) =>
  (await as(ctx, owner).get(`/catalog/products?search=${sku}`)).body.items[0].variants[0].stock as {
    unsold: number;
    reserved: number;
    available: number;
  };

describe("BR-07 order state machine", () => {
  it("rejects jumping from the initial DRAFT state straight to shipped or completed", async () => {
    const variantId = await product("BR07-DRAFT", 1000, 5);
    const c = await customer();
    const o = await draft(c, [{ variantId, qty: 1 }]);
    expect(o.state).toBe("DRAFT");
    expect(o.events.map((e: { newState: string }) => e.newState)).toEqual(["DRAFT"]);

    // Skip every required state and try to jump directly to late states.
    await as(ctx, owner).post(`/orders/${o.id}/complete`).expect(409);
    await as(ctx, owner)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH-ILLEGAL" })
      .expect(409);

    const after = await as(ctx, owner).get(`/orders/${o.id}`).expect(200);
    expect(after.body.state).toBe("DRAFT");
    expect(after.body.events.map((e: { newState: string }) => e.newState)).toEqual(["DRAFT"]);
    expect(after.body.shipping).toBeNull();
  });

  it("rejects jumping from RESERVED_WAITING_PAYMENT straight to shipped or completed", async () => {
    const variantId = await product("BR07-RES", 1000, 5);
    const c = await customer();
    const o = await draft(c, [{ variantId, qty: 1 }]);
    const confirmed = await confirm(o).expect(200);
    expect(confirmed.body.state).toBe("RESERVED_WAITING_PAYMENT");

    // Payment and address are still missing; shipping and completion must be refused.
    await as(ctx, owner)
      .post(`/orders/${o.id}/ship`, { carrier: "ไปรษณีย์ไทย", trackingCode: "TH-ILLEGAL" })
      .expect(409);
    await as(ctx, owner).post(`/orders/${o.id}/complete`).expect(409);

    const after = await as(ctx, owner).get(`/orders/${o.id}`).expect(200);
    expect(after.body.state).toBe("RESERVED_WAITING_PAYMENT");
    expect(after.body.events.map((e: { newState: string }) => e.newState)).toEqual([
      "DRAFT",
      "RESERVED_WAITING_PAYMENT",
    ]);
    expect(after.body.shipping).toBeNull();
  });
});

describe("FR-05.03 edit rules after reservation", () => {
  it("rejects editing items/quantities once stock is reserved and leaves lines unchanged", async () => {
    const variantId = await product("FR0503-RES", 1000, 5);
    const c = await customer();
    const o = await draft(c, [{ variantId, qty: 1 }]);
    const confirmed = await confirm(o).expect(200);
    expect(confirmed.body.state).toBe("RESERVED_WAITING_PAYMENT");
    expect(confirmed.body.items[0].reservation).toMatchObject({ state: "HELD", qty: 1 });
    expect(await available("FR0503-RES")).toEqual({ unsold: 5, reserved: 1, available: 4 });

    // Engine rule (replaceDraftItems): lines may only change while DRAFT or WAITING_VARIANT.
    await as(ctx, owner)
      .put(`/orders/${o.id}/items`, {
        version: confirmed.body.version,
        items: [{ variantId, qty: 3 }],
      })
      .expect(409);

    const after = await as(ctx, owner).get(`/orders/${o.id}`).expect(200);
    expect(after.body.state).toBe("RESERVED_WAITING_PAYMENT");
    expect(after.body.version).toBe(confirmed.body.version);
    expect(after.body.quote).toBeNull();
    expect(after.body.items).toHaveLength(1);
    expect(after.body.items[0]).toMatchObject({
      variantId,
      qty: 1,
      reservation: { state: "HELD", qty: 1 },
    });
    expect(await available("FR0503-RES")).toEqual({ unsold: 5, reserved: 1, available: 4 });
  });
});
