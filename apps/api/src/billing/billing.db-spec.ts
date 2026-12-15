/**
 * TASK 008 integration tests (real API + PostgreSQL test DB). All credits are SIMULATED (Phase 1).
 * Metering is exercised through the credit engine directly: billable AI calls arrive in TASK 011.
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
import {
  InsufficientCreditsError,
  markIndeterminate,
  release,
  reserve,
  settle,
} from "./credit-engine.js";

let ctx: TestContext;
let owner: Session;
let storeId: string;
let ownerB: Session;
let staff: Session;
let platformOwner: Session;
let prisma: PrismaService;
const MODEL = `test-model-${Date.now().toString(36)}`;

async function wallet(s: Session = owner) {
  return (await as(ctx, s).get("/wallet").expect(200)).body as {
    balanceMinor: number;
    heldMinor: number;
    availableMinor: number;
    addons: { slipCheck: boolean };
  };
}

beforeAll(async () => {
  ctx = await startApp();
  prisma = ctx.app.get(PrismaService);
  ({ session: owner, storeId } = await ownerWithStore(ctx, uniqueEmail("bill-a"), "ร้านเครดิต"));
  ownerB = (await ownerWithStore(ctx, uniqueEmail("bill-b"), "ร้าน B")).session;
  const staffEmail = uniqueEmail("bill-staff");
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  staff = await register(ctx, staffEmail);
  await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
  platformOwner = await register(ctx, uniqueEmail("bill-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [platformOwner.userId],
  );
  // Rates: 3 satang per 1,000 input tokens, 6 per 1,000 output tokens (demonstration rates).
  for (const [category, price] of [
    ["LLM_INPUT_TOKENS", 3],
    ["LLM_OUTPUT_TOKENS", 6],
  ] as const) {
    await as(ctx, platformOwner)
      .post("/platform/billing/rates", {
        provider: "test",
        model: MODEL,
        category,
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor: price,
        effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
      })
      .expect(201);
  }
});
afterAll(async () => {
  await ctx.close();
});

describe("simulated top-ups (FR-09.01, AC-23)", () => {
  it("QR path: pending credits nothing; the server-side simulation credits exactly once, even concurrently", async () => {
    const t = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: 10_000,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    expect(t.body).toMatchObject({ state: "PENDING", label: expect.stringContaining("SIMULATED") });
    expect(t.body.qrPayload).toMatch(/^ABA-SIMULATION-NOT-PAYABLE:/);
    expect((await wallet()).balanceMinor).toBe(0);
    const results = await Promise.all(
      [1, 2, 3].map(() => as(ctx, owner).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`)),
    );
    expect(results.map((r) => r.body.result).sort()).toEqual([
      "ALREADY_SETTLED",
      "ALREADY_SETTLED",
      "CONFIRMED",
    ]);
    expect(await wallet()).toMatchObject({
      balanceMinor: 10_000,
      heldMinor: 0,
      availableMinor: 10_000,
    });
  });

  it("rejects client-asserted success: no field can set amount or status; replayed key with other amount → 409", async () => {
    const key = randomUUID();
    await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: 500,
        idempotencyKey: key,
        state: "CONFIRMED",
      })
      .expect(400);
    await as(ctx, owner)
      .post("/wallet/topups", { mode: "SIMULATED_QR", amountMinor: 500, idempotencyKey: key })
      .expect(201);
    await as(ctx, owner)
      .post("/wallet/topups", { mode: "SIMULATED_QR", amountMinor: 900, idempotencyKey: key })
      .expect(409);
    const t = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_TRANSFER",
        amountMinor: 500,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await as(ctx, owner).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(400);
  });

  it("transfer path: Platform Owner approval credits once; rejection credits nothing", async () => {
    const before = (await wallet()).balanceMinor;
    const a = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_TRANSFER",
        amountMinor: 3_000,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    const r = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_TRANSFER",
        amountMinor: 7_000,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    const queue = await as(ctx, platformOwner).get("/platform/billing/topups").expect(200);
    expect(queue.body.map((q: { id: string }) => q.id)).toEqual(
      expect.arrayContaining([a.body.id, r.body.id]),
    );
    await as(ctx, platformOwner)
      .post(`/platform/billing/topups/${a.body.id}/review`, { approve: true })
      .expect(200);
    await as(ctx, platformOwner)
      .post(`/platform/billing/topups/${a.body.id}/review`, { approve: true })
      .expect(200);
    await as(ctx, platformOwner)
      .post(`/platform/billing/topups/${r.body.id}/review`, { approve: false })
      .expect(200);
    expect((await wallet()).balanceMinor).toBe(before + 3_000);
    const ledger = await as(ctx, owner).get("/wallet/ledger?pageSize=100").expect(200);
    expect(
      ledger.body.items.filter((e: { topupId: string }) => e.topupId === a.body.id),
    ).toHaveLength(1);
    expect(
      ledger.body.items.filter((e: { topupId: string }) => e.topupId === r.body.id),
    ).toHaveLength(0);
  });

  it("keeps wallet details owner-only and foreign/platform access out", async () => {
    await as(ctx, staff).get("/wallet").expect(403);
    await as(ctx, staff).get("/wallet/ledger").expect(403);
    await as(ctx, staff)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: 500,
        idempotencyKey: randomUUID(),
      })
      .expect(403);
    const mine = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: 500,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await as(ctx, ownerB).post(`/wallet/topups/${mine.body.id}/simulate-qr-payment`).expect(404);
    await as(ctx, owner)
      .post(`/platform/billing/topups/${mine.body.id}/review`, { approve: true })
      .expect(403);
    await as(ctx, platformOwner).get("/wallet").expect(403);
    expect((await wallet(ownerB)).balanceMinor).toBe(0);
  });
});

describe("metering: reserve before the call, settle after (FR-09.03/04, AC-23/24)", () => {
  const lines = [
    { category: "LLM_INPUT_TOKENS" as const, maxUnits: 100_000n },
    { category: "LLM_OUTPUT_TOKENS" as const, maxUnits: 100_000n },
  ];
  const tenant = <T>(fn: Parameters<PrismaService["withTenant"]>[1]) =>
    prisma.withTenant(storeId, fn) as Promise<T>;

  it("reserves the worst case, settles actual usage at the captured rate and releases the rest", async () => {
    const before = await wallet();
    const r = await tenant<Awaited<ReturnType<typeof reserve>>>((tx) =>
      reserve(tx, storeId, { callKey: randomUUID(), provider: "test", model: MODEL, lines }),
    );
    expect(r.maximumMinor).toBe(900n); // 100k×3/1000 + 100k×6/1000
    expect(await wallet()).toMatchObject({
      heldMinor: before.heldMinor + 900,
      availableMinor: before.availableMinor - 900,
    });

    // A later rate change must not affect this call (captured rate).
    await as(ctx, platformOwner)
      .post("/platform/billing/rates", {
        provider: "test",
        model: MODEL,
        category: "LLM_INPUT_TOKENS",
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor: 300,
        effectiveFrom: new Date().toISOString(),
      })
      .expect(201);
    const s = await tenant<Awaited<ReturnType<typeof settle>>>((tx) =>
      settle(
        tx,
        storeId,
        r.holdId,
        [
          { category: "LLM_INPUT_TOKENS", units: 1_234n },
          { category: "LLM_OUTPUT_TOKENS", units: 500n },
        ],
        "call-1",
      ),
    );
    expect(s.chargeMinor).toBe(4n + 3n); // ceil(1234×3/1000)=4, ceil(500×6/1000)=3
    const again = await tenant<Awaited<ReturnType<typeof settle>>>((tx) =>
      settle(tx, storeId, r.holdId, [], null),
    );
    expect(again).toMatchObject({ alreadySettled: true, chargeMinor: 7n });
    expect(await wallet()).toMatchObject({
      balanceMinor: before.balanceMinor - 7,
      heldMinor: before.heldMinor,
    });
  });

  it("denies a call when available credit is insufficient and never lets concurrent holds exceed the balance", async () => {
    const { availableMinor } = await wallet();
    // Input rate is now 300/1000 (version 2): 20k input + 20k output tokens → 6,000 + 120 = 6,120 per call.
    const big = [
      { category: "LLM_INPUT_TOKENS" as const, maxUnits: 20_000n },
      { category: "LLM_OUTPUT_TOKENS" as const, maxUnits: 20_000n },
    ];
    const max = 6_120n;
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        tenant((tx) =>
          reserve(tx, storeId, {
            callKey: randomUUID(),
            provider: "test",
            model: MODEL,
            lines: big,
          }),
        ),
      ),
    );
    const held = attempts.filter((a) => a.status === "fulfilled") as PromiseFulfilledResult<
      Awaited<ReturnType<typeof reserve>>
    >[];
    const denied = attempts.filter((a) => a.status === "rejected");
    expect(denied.every((d) => d.reason instanceof InsufficientCreditsError)).toBe(true);
    const totalHeld = held.reduce((sum, h) => sum + h.value.maximumMinor, 0n);
    expect(totalHeld).toBeLessThanOrEqual(BigInt(availableMinor));
    expect(held.length).toBe(Number(BigInt(availableMinor) / max));
    expect(held.every((h) => h.value.maximumMinor === max)).toBe(true);
    const w = await wallet();
    expect(w.availableMinor).toBeGreaterThanOrEqual(0);
    for (const h of held) await tenant((tx) => release(tx, storeId, h.value.holdId));
    expect((await wallet()).heldMinor).toBe(w.heldMinor - Number(totalHeld));
  });

  it("is idempotent per call key and keeps an indeterminate hold until reconciled (no invented usage)", async () => {
    const callKey = randomUUID();
    const small = [{ category: "LLM_OUTPUT_TOKENS" as const, maxUnits: 1_000n }];
    const a = await tenant<Awaited<ReturnType<typeof reserve>>>((tx) =>
      reserve(tx, storeId, { callKey, provider: "test", model: MODEL, lines: small }),
    );
    const b = await tenant<Awaited<ReturnType<typeof reserve>>>((tx) =>
      reserve(tx, storeId, { callKey, provider: "test", model: MODEL, lines: small }),
    );
    expect(b).toMatchObject({ holdId: a.holdId, existing: true });
    await tenant((tx) => markIndeterminate(tx, storeId, a.holdId));
    const pending = await tenant<{ status: string } | null>((tx) =>
      tx.usageRecord.findFirst({
        where: { merchantId: storeId, holdId: a.holdId },
        select: { status: true },
      }),
    );
    expect(pending?.status).toBe("PENDING_RECONCILIATION");
    expect((await wallet()).heldMinor).toBeGreaterThanOrEqual(Number(a.maximumMinor));
    await tenant((tx) => release(tx, storeId, a.holdId));
  });

  it("refuses to reuse a call key after its hold finished or with different inputs (no free usage)", async () => {
    const small = [{ category: "LLM_OUTPUT_TOKENS" as const, maxUnits: 1_000n }];
    const callKey = randomUUID();
    const r = await tenant<Awaited<ReturnType<typeof reserve>>>((tx) =>
      reserve(tx, storeId, { callKey, provider: "test", model: MODEL, lines: small }),
    );
    await expect(
      tenant((tx) =>
        reserve(tx, storeId, {
          callKey,
          provider: "test",
          model: MODEL,
          lines: [{ category: "LLM_OUTPUT_TOKENS", maxUnits: 2_000n }],
        }),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await tenant((tx) =>
      settle(tx, storeId, r.holdId, [{ category: "LLM_OUTPUT_TOKENS", units: 10n }], null),
    );
    await expect(
      tenant((tx) =>
        reserve(tx, storeId, { callKey, provider: "test", model: MODEL, lines: small }),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("releases expired holds that never reported usage before the next reservation", async () => {
    const small = [{ category: "LLM_OUTPUT_TOKENS" as const, maxUnits: 1_000n }];
    const before = await wallet();
    const stale = await tenant<Awaited<ReturnType<typeof reserve>>>((tx) =>
      reserve(tx, storeId, { callKey: randomUUID(), provider: "test", model: MODEL, lines: small }),
    );
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    await ctx.owner.query(
      "UPDATE credit_holds SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [stale.holdId],
    );
    await ctx.owner.query("COMMIT");
    const next = await tenant<Awaited<ReturnType<typeof reserve>>>((tx) =>
      reserve(tx, storeId, { callKey: randomUUID(), provider: "test", model: MODEL, lines: small }),
    );
    expect((await wallet()).heldMinor).toBe(before.heldMinor + Number(next.maximumMinor));
    await tenant((tx) => release(tx, storeId, next.holdId));
  });

  it("reconciles the wallet with the ledger exactly", async () => {
    const w = await wallet();
    await ctx.owner.query("BEGIN");
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    const sums = await ctx.owner.query(
      "SELECT COALESCE(SUM(balance_delta),0)::bigint AS b, COALESCE(SUM(held_delta),0)::bigint AS h FROM credit_ledger_entries WHERE merchant_id = $1",
      [storeId],
    );
    await ctx.owner.query("COMMIT");
    expect(Number(sums.rows[0].b)).toBe(w.balanceMinor);
    expect(Number(sums.rows[0].h)).toBe(w.heldMinor);
  });
});

describe("rates, usage and summaries", () => {
  it("shows current rates and own-store usage to the owner; platform summary to the Platform Owner only", async () => {
    const rates = await as(ctx, owner).get("/wallet/rates").expect(200);
    expect(
      rates.body.items.find(
        (r: { model: string; category: string }) =>
          r.model === MODEL && r.category === "LLM_INPUT_TOKENS",
      ),
    ).toMatchObject({
      version: 2,
      priceMinor: 300,
    });
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const usage = await as(ctx, owner).get(`/wallet/usage?from=${from}&to=${to}`).expect(200);
    expect(
      usage.body.items.some(
        (u: { category: string; chargeMinor: number }) =>
          u.category === "LLM_INPUT_TOKENS" && u.chargeMinor >= 4,
      ),
    ).toBe(true);
    const summary = await as(ctx, platformOwner)
      .get(`/platform/billing/summary?from=${from}&to=${to}`)
      .expect(200);
    const row = summary.body.items.find((i: { storeId: string }) => i.storeId === storeId);
    expect(row.topupsMinor).toBeGreaterThanOrEqual(13_000);
    expect(Object.keys(row).sort()).toEqual([
      "chargesMinor",
      "storeId",
      "storeName",
      "topupsMinor",
    ]);
    await as(ctx, owner).get(`/platform/billing/summary?from=${from}&to=${to}`).expect(403);
  });

  it("refuses a new rate version that starts before the current one", async () => {
    await as(ctx, platformOwner)
      .post("/platform/billing/rates", {
        provider: "test",
        model: MODEL,
        category: "LLM_INPUT_TOKENS",
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor: 1,
        effectiveFrom: new Date(Date.now() - 3_600_000).toISOString(),
      })
      .expect(409);
  });

  it("lets the owner opt in to the paid slip-check add-on (not live: no provider configured)", async () => {
    expect(
      (await as(ctx, owner).put("/wallet/addons/slip-check", { enabled: true }).expect(200)).body,
    ).toEqual({ slipCheck: true });
    expect((await wallet()).addons).toEqual({ slipCheck: true });
    await as(ctx, staff).put("/wallet/addons/slip-check", { enabled: false }).expect(403);
  });
});
