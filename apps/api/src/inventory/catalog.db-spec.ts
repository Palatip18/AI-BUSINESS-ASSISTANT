/** TASK 006 integration tests: catalog, SKU rules, stock movements, concurrency and tenant isolation. */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  as,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let ownerA: Session;
let ownerB: Session;
beforeAll(async () => {
  ctx = await startApp();
  ownerA = (await ownerWithStore(ctx, uniqueEmail("cat-a"), "ร้าน A")).session;
  ownerB = (await ownerWithStore(ctx, uniqueEmail("cat-b"), "ร้าน B")).session;
});
afterAll(async () => {
  await ctx.close();
});

const tee = (stock: number, price = 25000) => ({
  name: "เสื้อยืด",
  category: "เสื้อผ้า",
  description: "ผ้าฝ้าย",
  salesUnit: "ตัว",
  variants: [
    {
      sku: "TEE-BLK-M",
      label: "ดำ M",
      options: { สี: "ดำ", ไซซ์: "M" },
      priceMinor: price,
      initialStock: stock,
    },
    {
      sku: "TEE-WHT-M",
      label: "ขาว M",
      options: { สี: "ขาว", ไซซ์: "M" },
      priceMinor: price,
      initialStock: 1,
    },
  ],
});

const stock = (s: Session, variantId: string, kind: string, quantity: number, requestKey: string) =>
  as(ctx, s).post(`/catalog/variants/${variantId}/stock`, { kind, quantity, requestKey });

describe("products and variants", () => {
  it("creates products with variants, default variant, receipts, and the same SKU in another store", async () => {
    const a = await as(ctx, ownerA).post("/catalog/products", tee(10)).expect(201);
    expect(a.body.variants).toHaveLength(2);
    expect(a.body.variants[0]).toMatchObject({
      sku: "TEE-BLK-M",
      isDefault: true,
      priceMinor: 25000,
    });
    expect(a.body.variants[0].stock).toEqual({ unsold: 10, reserved: 0, available: 10, sold: 0 });

    const b = await as(ctx, ownerB).post("/catalog/products", tee(3, 19900)).expect(201);
    expect(b.body.variants[0]).toMatchObject({ sku: "TEE-BLK-M", priceMinor: 19900 });

    await as(ctx, ownerA).post("/catalog/products", tee(1)).expect(409);
    const movements = await as(ctx, ownerA)
      .get(`/catalog/variants/${a.body.variants[0].id}/movements`)
      .expect(200);
    expect(movements.body).toMatchObject([{ kind: "RECEIPT", unsoldDelta: 10, reservedDelta: 0 }]);
  });

  it("supports a product without options (single default SKU) and store-defined categories", async () => {
    const mug = await as(ctx, ownerA)
      .post("/catalog/products", {
        name: "แก้วมัค",
        category: "ของใช้",
        description: null,
        salesUnit: "ใบ",
        variants: [{ sku: "MUG-WHT-STD", label: "มาตรฐาน", priceMinor: 15900, initialStock: 4 }],
      })
      .expect(201);
    expect(mug.body.variants).toMatchObject([{ isDefault: true, options: {} }]);
    const categories = await as(ctx, ownerA).get("/catalog/categories").expect(200);
    expect(categories.body).toEqual(expect.arrayContaining(["ของใช้", "เสื้อผ้า"]));
  });

  it("searches, filters and paginates within the store only", async () => {
    const page = await as(ctx, ownerA)
      .get("/catalog/products?search=tee-blk&pageSize=1")
      .expect(200);
    expect(page.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(page.body.items[0].name).toBe("เสื้อยืด");
    const filtered = await as(ctx, ownerA)
      .get(`/catalog/products?category=${encodeURIComponent("ของใช้")}`)
      .expect(200);
    expect(filtered.body.items.map((p: { name: string }) => p.name)).toEqual(["แก้วมัค"]);
    const b = await as(ctx, ownerB).get("/catalog/products").expect(200);
    expect(b.body.total).toBe(1);
    await as(ctx, ownerA).get("/catalog/products?pageSize=1000").expect(400);
  });

  it("validates input and rejects unknown fields", async () => {
    const bad = (body: object) => as(ctx, ownerA).post("/catalog/products", body).expect(400);
    await bad({ ...tee(1), salesUnit: " " });
    await bad({ ...tee(1), variants: [] });
    await bad({ ...tee(1), variants: [{ ...tee(1).variants[0], priceMinor: 10.5 }] });
    await bad({ ...tee(1), variants: [{ ...tee(1).variants[0], sku: "bad sku!" }] });
    await bad({ ...tee(1), merchantId: "00000000-0000-4000-8000-000000000000" });
  });

  it("archives and restores without deleting history; price changes keep existing order line snapshots", async () => {
    const p = await as(ctx, ownerA)
      .post("/catalog/products", {
        name: "หมวก",
        category: "เครื่องประดับ",
        description: null,
        salesUnit: "ใบ",
        variants: [{ sku: "CAP-NVY", label: "กรม", priceMinor: 24900, initialStock: 2 }],
      })
      .expect(201);
    const variant = p.body.variants[0];
    // A draft order line referencing the old price (order module arrives in TASK 007; arranged directly).
    const store = (await as(ctx, ownerA).get("/auth/session")).body.store.id as string;
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [store]);
    const cust = await ctx.owner.query(
      "INSERT INTO customers (merchant_id) VALUES ($1) RETURNING id",
      [store],
    );
    const order = await ctx.owner.query(
      "INSERT INTO orders (merchant_id, customer_id, number) VALUES ($1, $2, 'T-CAP-1') RETURNING id",
      [store, cust.rows[0].id],
    );
    await ctx.owner.query(
      `INSERT INTO order_items (merchant_id, order_id, variant_id, sku_snapshot, name_snapshot, sales_unit_snapshot, unit_price_minor, qty)
       VALUES ($1, $2, $3, 'CAP-NVY', 'หมวก', 'ใบ', 24900, 1)`,
      [store, order.rows[0].id, variant.id],
    );
    await ctx.owner.query("COMMIT");

    const repriced = await as(ctx, ownerA)
      .patch(`/catalog/variants/${variant.id}`, { priceMinor: 19900 })
      .expect(200);
    expect(repriced.body.variants[0].priceMinor).toBe(19900);
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [store]);
    const line = await ctx.owner.query(
      "SELECT unit_price_minor FROM order_items WHERE order_id = $1",
      [order.rows[0].id],
    );
    await ctx.owner.query("COMMIT");
    expect(Number(line.rows[0].unit_price_minor)).toBe(24900);

    await as(ctx, ownerA).post(`/catalog/products/${p.body.id}/archive`).expect(201);
    const active = await as(ctx, ownerA).get("/catalog/products?search=CAP").expect(200);
    expect(active.body.total).toBe(0);
    const archived = await as(ctx, ownerA)
      .get("/catalog/products?search=CAP&status=ARCHIVED")
      .expect(200);
    expect(archived.body.total).toBe(1);
    await as(ctx, ownerA).get(`/catalog/products/${p.body.id}`).expect(200);
    await as(ctx, ownerA).post(`/catalog/products/${p.body.id}/unarchive`).expect(201);
  });
});

describe("stock movements (FR-02.03/04, BR-03)", () => {
  let variantId: string;
  beforeAll(async () => {
    const p = await as(ctx, ownerA)
      .post("/catalog/products", {
        name: "ถุงผ้า",
        category: "กระเป๋า",
        description: null,
        salesUnit: "ใบ",
        variants: [{ sku: "TOTE-NAT", label: "สีธรรมชาติ", priceMinor: 19900, initialStock: 5 }],
      })
      .expect(201);
    variantId = p.body.variants[0].id as string;
  });

  it("records receipts and adjustments and never goes below zero or below reserved", async () => {
    expect(
      (await stock(ownerA, variantId, "RECEIPT", 3, "receipt-key-001").expect(201)).body.stock
        .available,
    ).toBe(8);
    expect(
      (await stock(ownerA, variantId, "ADJUSTMENT", -2, "adjust-key-001").expect(201)).body.stock
        .available,
    ).toBe(6);
    await stock(ownerA, variantId, "ADJUSTMENT", -7, "adjust-key-002").expect(409);
    await stock(ownerA, variantId, "RECEIPT", -1, "receipt-key-002").expect(400);
    await stock(ownerA, variantId, "ADJUSTMENT", 0, "adjust-key-003").expect(400);
    const p = await as(ctx, ownerA).get("/catalog/products?search=TOTE").expect(200);
    expect(p.body.items[0].variants[0].stock).toEqual({ unsold: 6, reserved: 0, available: 6 });
  });

  it("is idempotent per request key, and rejects a reused key with a different payload", async () => {
    const first = await stock(ownerA, variantId, "RECEIPT", 4, "retry-key-001").expect(201);
    const retry = await stock(ownerA, variantId, "RECEIPT", 4, "retry-key-001").expect(201);
    expect(first.body.applied).toBe(true);
    expect(retry.body).toEqual({ applied: false, stock: first.body.stock });
    await stock(ownerA, variantId, "RECEIPT", 5, "retry-key-001").expect(409);
  });

  it("never oversells under concurrent negative adjustments (last units)", async () => {
    const before = (await as(ctx, ownerA).get("/catalog/products?search=TOTE")).body.items[0]
      .variants[0].stock.available as number;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        stock(ownerA, variantId, "ADJUSTMENT", -3, `race-key-${i}-xyz`),
      ),
    );
    const ok = results.filter((r) => r.status === 201).length;
    const after = (await as(ctx, ownerA).get("/catalog/products?search=TOTE")).body.items[0]
      .variants[0].stock;
    expect(ok).toBe(Math.floor(before / 3));
    expect(after.available).toBe(before - 3 * ok);
    expect(after.available).toBeGreaterThanOrEqual(0);
    const movements = await as(ctx, ownerA)
      .get(`/catalog/variants/${variantId}/movements`)
      .expect(200);
    const net = movements.body.reduce(
      (sum: number, m: { unsoldDelta: number }) => sum + m.unsoldDelta,
      0,
    );
    expect(net).toBe(after.unsold);
  });

  it("lets store staff manage stock, and keeps other stores and platform accounts out", async () => {
    const staffEmail = uniqueEmail("cat-staff");
    const invite = await as(ctx, ownerA)
      .post("/store/invitations", { email: staffEmail })
      .expect(201);
    const staff = await register(ctx, staffEmail);
    await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
    await stock(staff, variantId, "RECEIPT", 1, "staff-key-0001").expect(201);

    await as(ctx, ownerB).get(`/catalog/variants/${variantId}/movements`).expect(404);
    await stock(ownerB, variantId, "RECEIPT", 100, "cross-key-0001").expect(404);
    await as(ctx, ownerB).patch(`/catalog/variants/${variantId}`, { priceMinor: 1 }).expect(404);
    const loner = await register(ctx, uniqueEmail("cat-none"));
    await as(ctx, loner).get("/catalog/products").expect(403);
  });
});
