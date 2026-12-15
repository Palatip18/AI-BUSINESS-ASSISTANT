/**
 * NFR-02 / AC-12 integration test (real API + PostgreSQL test DB):
 * creates a store with an owner, products, orders (one unpaid, one paid), a wallet top-up and a credit
 * charge; records dashboard totals for an explicit date range, the wallet balance and the ledger;
 * closes the Nest app, starts a brand-new app instance against the same database, signs in again as the
 * same user, and asserts the business data, dashboard totals, wallet and ledger are identical.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";
import { reserve, settle, type RateCategory } from "../billing/credit-engine.js";
import {
  as,
  login,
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

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

const MODEL = `persist-model-${Date.now().toString(36)}`;

async function charge(storeId: string, category: RateCategory, units: bigint) {
  const prisma = ctx.app.get(PrismaService);
  const hold = await prisma.withTenant(storeId, (tx) =>
    reserve(tx, storeId, {
      callKey: randomUUID(),
      provider: "persist-test",
      model: MODEL,
      lines: [{ category, maxUnits: units }],
    }),
  );
  await prisma.withTenant(storeId, (tx) =>
    settle(tx, storeId, hold.holdId, [{ category, units }], `prov-${randomUUID()}`),
  );
}

beforeAll(async () => {
  ctx = await startApp();
});

afterAll(async () => {
  await ctx.close();
});

describe("NFR-02 / AC-12 state survives an application restart", () => {
  it("keeps store data, dashboard totals, wallet balance and ledger identical after restart", async () => {
    const email = uniqueEmail("persist-owner");
    const { session: firstOwner, storeId } = await ownerWithStore(
      ctx,
      email,
      "ร้านทดสอบการรีสตาร์ท",
    );

    // Store settings, products, customers, orders and payment configuration.
    await as(ctx, firstOwner)
      .put("/store/settings", {
        storeName: "ร้านทดสอบการรีสตาร์ท",
        holdMinutes: 30,
        salesPolicy: null,
        paymentPolicy: null,
        shippingPolicy: null,
        shippingFeeMinor: 5000,
        freeShippingMinSubtotalMinor: null,
        bankInstruction: "บัญชีจำลองสำหรับทดสอบเท่านั้น",
      })
      .expect(200);

    const productIds: string[] = [];
    const variantIds: string[] = [];
    for (const [sku, priceMinor] of [
      ["PERSIST-TEE", 20_000],
      ["PERSIST-MUG", 12_500],
    ] as const) {
      const p = await as(ctx, firstOwner)
        .post("/catalog/products", {
          name: `สินค้า ${sku}`,
          category: "ทดสอบ",
          description: null,
          salesUnit: "ชิ้น",
          variants: [{ sku, label: "มาตรฐาน", priceMinor, initialStock: 20 }],
        })
        .expect(201);
      productIds.push(String(p.body.id));
      variantIds.push(String(p.body.variants[0].id));
    }

    const customer = await as(ctx, firstOwner)
      .post("/customers", { displayName: "ลูกค้าทดสอบการรีสตาร์ท" })
      .expect(201);
    const customerId = String(customer.body.id);

    async function confirmedOrder(variantId: string, qty: number) {
      const draft = await as(ctx, firstOwner)
        .post("/orders", { customerId, items: [{ variantId, qty }] })
        .expect(201);
      await as(ctx, firstOwner)
        .post(`/orders/${String(draft.body.id)}/confirm`, {
          version: draft.body.version,
          summaryHash: draft.body.quote.summaryHash,
          idempotencyKey: randomUUID(),
        })
        .expect((r) => expect([200, 201]).toContain(r.status));
      const detail = await as(ctx, firstOwner).get(`/orders/${String(draft.body.id)}`).expect(200);
      return {
        id: String(draft.body.id),
        totalMinor: Number(detail.body.totalMinor),
      };
    }

    // One confirmed but unpaid order.
    const unpaid = await confirmedOrder(variantIds[0]!, 1);

    // One confirmed and paid order (evidence upload + owner verification).
    const toPay = await confirmedOrder(variantIds[1]!, 2);
    const evidence = await ctx
      .http()
      .post(`/orders/${toPay.id}/evidence`)
      .set("Cookie", firstOwner.cookie)
      .set("Origin", ORIGIN)
      .set("x-csrf-token", firstOwner.csrf)
      .attach("file", PNG, { filename: "slip.png", contentType: "image/png" })
      .expect(201);
    await as(ctx, firstOwner)
      .post(`/payments/${String(evidence.body.paymentId)}/verify`, {
        decision: "CONFIRM",
        amountMinor: toPay.totalMinor,
        reference: `PERSIST-${randomUUID()}`,
        idempotencyKey: randomUUID(),
      })
      .expect(200);

    // Wallet top-up (simulated QR) and a billed AI-usage charge.
    const platformOwner = await register(ctx, uniqueEmail("persist-po"));
    await ctx.owner.query(
      "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
    );
    await ctx.owner.query(
      "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
      [platformOwner.userId],
    );
    await as(ctx, platformOwner)
      .post("/platform/billing/rates", {
        provider: "persist-test",
        model: MODEL,
        category: "LLM_INPUT_TOKENS",
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor: 5,
        effectiveFrom: new Date(Date.now() - 1000).toISOString(),
      })
      .expect(201);

    const topup = await as(ctx, firstOwner)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: 50_000,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await as(ctx, firstOwner)
      .post(`/wallet/topups/${String(topup.body.id)}/simulate-qr-payment`)
      .expect(200);
    await charge(storeId, "LLM_INPUT_TOKENS", 1000n);

    const now = Date.now();
    const from = new Date(now - 86_400_000).toISOString();
    const to = new Date(now + 86_400_000).toISOString();
    const range = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

    const beforeDashboard = await as(ctx, firstOwner).get(`/store/dashboard?${range}`).expect(200);
    const beforeWallet = await as(ctx, firstOwner).get("/wallet").expect(200);
    const beforeLedger = await as(ctx, firstOwner)
      .get("/wallet/ledger?pageSize=100")
      .expect(200);
    const beforeProducts = await as(ctx, firstOwner).get("/catalog/products").expect(200);
    const beforeOrders = await as(ctx, firstOwner).get("/orders").expect(200);
    const beforeCustomers = await as(ctx, firstOwner).get("/customers").expect(200);

    // Sanity: the pre-restart state actually contains the created business and billing records.
    expect(beforeWallet.body.balanceMinor).toBeGreaterThan(0);
    expect(beforeDashboard.body.sales.confirmedPayments).toBe(1);
    expect(beforeDashboard.body.sales.paidMinor).toBe(toPay.totalMinor);
    expect(beforeDashboard.body.orders.RESERVED_WAITING_PAYMENT.totalMinor).toBe(unpaid.totalMinor);
    expect((beforeLedger.body.items as { kind: string }[]).some((e) => e.kind === "TOPUP")).toBe(
      true,
    );
    expect((beforeLedger.body.items as { kind: string }[]).some((e) => e.kind === "CHARGE")).toBe(
      true,
    );

    // Close the app and start a completely new instance against the same test database.
    await ctx.close();
    ctx = await startApp();
    const secondOwner: Session = await login(ctx, email);

    // Same user owns the same store and all data is still readable.
    expect(secondOwner.userId).toBe(firstOwner.userId);
    expect(secondOwner.email).toBe(email);
    expect(firstOwner.cookie).not.toBe(secondOwner.cookie);

    const afterProducts = await as(ctx, secondOwner).get("/catalog/products").expect(200);
    const afterOrders = await as(ctx, secondOwner).get("/orders").expect(200);
    const afterCustomers = await as(ctx, secondOwner).get("/customers").expect(200);
    expect(afterProducts.body).toEqual(beforeProducts.body);
    expect(afterOrders.body).toEqual(beforeOrders.body);
    expect(afterCustomers.body).toEqual(beforeCustomers.body);

    for (const orderId of [unpaid.id, toPay.id]) {
      const detail = await as(ctx, secondOwner).get(`/orders/${orderId}`).expect(200);
      expect(detail.body.id).toBe(orderId);
    }
    const paidDetail = await as(ctx, secondOwner).get(`/orders/${toPay.id}`).expect(200);
    expect(paidDetail.body.state).toBe("PAID_WAITING_ADDRESS");
    const unpaidDetail = await as(ctx, secondOwner).get(`/orders/${unpaid.id}`).expect(200);
    expect(unpaidDetail.body.state).toBe("RESERVED_WAITING_PAYMENT");

    // Dashboard totals for the same explicit date range are identical.
    const afterDashboard = await as(ctx, secondOwner).get(`/store/dashboard?${range}`).expect(200);
    expect(afterDashboard.body).toEqual(beforeDashboard.body);

    // Wallet balance and ledger are identical.
    const afterWallet = await as(ctx, secondOwner).get("/wallet").expect(200);
    expect(afterWallet.body).toEqual(beforeWallet.body);
    const afterLedger = await as(ctx, secondOwner).get("/wallet/ledger?pageSize=100").expect(200);
    expect(afterLedger.body).toEqual(beforeLedger.body);

    // References still resolve to the same created records.
    expect(productIds).toHaveLength(2);
  }, 60_000);
});
