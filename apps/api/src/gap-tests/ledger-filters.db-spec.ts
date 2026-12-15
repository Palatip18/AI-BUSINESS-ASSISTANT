/**
 * FR-09.07 integration test (real API + PostgreSQL test DB): own-store wallet usage date filtering, invalid
 * range rejection and tenant isolation for wallet/ledger and wallet/usage.
 *
 * NOTE: The current API implements only from/to for /wallet/usage. /wallet/ledger accepts only page/pageSize,
 * and /wallet/usage has no category query filter (unknown query keys are stripped). Those requirement parts
 * cannot be asserted without production changes and are reported as gaps rather than faked here.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service.js";
import {
  as,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";
import { reserve, settle, type RateCategory } from "../billing/credit-engine.js";

let ctx: TestContext;
let prisma: PrismaService;
let ownerA: Session;
let storeA: string;
let ownerB: Session;
let storeB: string;
let topupA: string;
let topupB: string;
const MODEL = `filter-model-${Date.now().toString(36)}`;

async function sql(storeId: string, text: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    return (await ctx.owner.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

async function topUp(owner: Session, amountMinor: number) {
  const t = await as(ctx, owner)
    .post("/wallet/topups", {
      mode: "SIMULATED_QR",
      amountMinor,
      idempotencyKey: randomUUID(),
    })
    .expect(201);
  await as(ctx, owner).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(200);
  return t.body.id as string;
}

async function charge(storeId: string, category: RateCategory, units: bigint) {
  const hold = await prisma.withTenant(storeId, (tx) =>
    reserve(tx, storeId, {
      callKey: randomUUID(),
      provider: "filter-test",
      model: MODEL,
      lines: [{ category, maxUnits: units }],
    }),
  );
  await prisma.withTenant(storeId, (tx) =>
    settle(tx, storeId, hold.holdId, [{ category, units }], `prov-${randomUUID()}`),
  );
  return hold.usageId;
}

const usageItems = (body: unknown) =>
  (body as { items: { day: string; category: string; units: number; chargeMinor: number }[] }).items.map(
    (i) => ({ category: i.category, units: i.units, chargeMinor: i.chargeMinor }),
  );

beforeAll(async () => {
  ctx = await startApp();
  prisma = ctx.app.get(PrismaService);
  ({ session: ownerA, storeId: storeA } = await ownerWithStore(
    ctx,
    uniqueEmail("filt-a"),
    "ร้านตัวกรอง A",
  ));
  ({ session: ownerB, storeId: storeB } = await ownerWithStore(
    ctx,
    uniqueEmail("filt-b"),
    "ร้านตัวกรอง B",
  ));
  const po = await register(ctx, uniqueEmail("filt-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [po.userId],
  );
  for (const [category, priceMinor] of [
    ["LLM_INPUT_TOKENS", 3],
    ["EMBEDDING_TOKENS", 5],
  ] as const) {
    await as(ctx, po)
      .post("/platform/billing/rates", {
        provider: "filter-test",
        model: MODEL,
        category,
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor,
        effectiveFrom: new Date(Date.now() - 1000).toISOString(),
      })
      .expect(201);
  }

  topupA = await topUp(ownerA, 50_000);
  topupB = await topUp(ownerB, 50_000);

  // Store A: one recent LLM charge and one embedding charge moved 10 days into the past.
  await charge(storeA, "LLM_INPUT_TOKENS", 1000n);
  const oldUsageA = await charge(storeA, "EMBEDDING_TOKENS", 500n);
  await sql(
    storeA,
    "UPDATE usage_records SET created_at = now() - interval '10 days' WHERE merchant_id = $1 AND id = $2",
    [storeA, oldUsageA],
  );

  // Store B: one recent embedding charge with distinct units/charge.
  await charge(storeB, "EMBEDDING_TOKENS", 200n);
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-09.07 ledger and usage filters", () => {
  it("wallet/usage date range returns only rows inside the window and keeps tenants isolated", async () => {
    const now = Date.now();
    const recentFrom = new Date(now - 2 * 86_400_000).toISOString();
    const recentTo = new Date(now + 86_400_000).toISOString();
    const oldFrom = new Date(now - 11 * 86_400_000).toISOString();
    const oldTo = new Date(now - 9 * 86_400_000).toISOString();

    const recentA = await as(ctx, ownerA)
      .get(
        `/wallet/usage?from=${encodeURIComponent(recentFrom)}&to=${encodeURIComponent(recentTo)}`,
      )
      .expect(200);
    expect(usageItems(recentA.body)).toEqual([
      { category: "LLM_INPUT_TOKENS", units: 1000, chargeMinor: 3 },
    ]);

    const oldA = await as(ctx, ownerA)
      .get(`/wallet/usage?from=${encodeURIComponent(oldFrom)}&to=${encodeURIComponent(oldTo)}`)
      .expect(200);
    expect(usageItems(oldA.body)).toEqual([
      { category: "EMBEDDING_TOKENS", units: 500, chargeMinor: 3 },
    ]);

    // Store B sees only its own row in the recent window, and none of store A's rows in the old window.
    const recentB = await as(ctx, ownerB)
      .get(
        `/wallet/usage?from=${encodeURIComponent(recentFrom)}&to=${encodeURIComponent(recentTo)}`,
      )
      .expect(200);
    expect(usageItems(recentB.body)).toEqual([
      { category: "EMBEDDING_TOKENS", units: 200, chargeMinor: 1 },
    ]);

    const oldB = await as(ctx, ownerB)
      .get(`/wallet/usage?from=${encodeURIComponent(oldFrom)}&to=${encodeURIComponent(oldTo)}`)
      .expect(200);
    expect(usageItems(oldB.body)).toEqual([]);
  });

  it("rejects invalid or incomplete usage date ranges", async () => {
    const now = Date.now();
    const future = new Date(now + 86_400_000).toISOString();
    const past = new Date(now - 86_400_000).toISOString();

    await as(ctx, ownerA)
      .get(`/wallet/usage?from=${encodeURIComponent(future)}&to=${encodeURIComponent(past)}`)
      .expect(400);
    await as(ctx, ownerA)
      .get(`/wallet/usage?from=not-a-date&to=${encodeURIComponent(past)}`)
      .expect(400);
    await as(ctx, ownerA)
      .get(`/wallet/usage?from=${encodeURIComponent(past)}`)
      .expect(400);
    await as(ctx, ownerA)
      .get(`/wallet/usage?to=${encodeURIComponent(past)}`)
      .expect(400);
  });

  it("wallet/ledger keeps tenant scope, paginates, and never shows another store's entries", async () => {
    const fullA = await as(ctx, ownerA).get("/wallet/ledger?pageSize=100").expect(200);
    const fullB = await as(ctx, ownerB).get("/wallet/ledger?pageSize=100").expect(200);
    const idsA = new Set((fullA.body.items as { id: string }[]).map((i) => i.id));
    expect(idsA.size).toBeGreaterThan(0);
    expect(fullB.body.items.length).toBeGreaterThan(0);

    for (const item of fullB.body.items as { id: string; topupId: string | null }[]) {
      expect(idsA.has(item.id)).toBe(false);
      expect(item.topupId).not.toBe(topupA);
    }
    for (const topupId of (fullA.body.items as { topupId: string | null }[]).map((i) => i.topupId)) {
      expect(topupId).not.toBe(topupB);
    }
    expect(
      (fullA.body.items as { topupId: string | null }[]).some((i) => i.topupId === topupA),
    ).toBe(true);
    expect(
      (fullB.body.items as { topupId: string | null }[]).some((i) => i.topupId === topupB),
    ).toBe(true);

    const page1 = await as(ctx, ownerA).get("/wallet/ledger?page=1&pageSize=2").expect(200);
    const page2 = await as(ctx, ownerA).get("/wallet/ledger?page=2&pageSize=2").expect(200);
    expect(page1.body).toMatchObject({ page: 1, pageSize: 2, total: fullA.body.total });
    expect(page1.body.items).toHaveLength(2);
    expect(page2.body.items).toHaveLength(2);
    expect(page1.body.items[0].id).toBe(fullA.body.items[0].id);
    expect(page2.body.items[0].id).toBe(fullA.body.items[2].id);
    expect(page1.body.items[0].id).not.toBe(page2.body.items[0].id);
  });
});
