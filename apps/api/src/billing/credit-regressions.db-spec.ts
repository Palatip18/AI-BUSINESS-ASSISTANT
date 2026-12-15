/**
 * Credit regression tests against the real API + PostgreSQL test DB.
 * Metering is exercised through the credit engine directly.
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
  lockWallet,
  markIndeterminate,
  release,
  releaseExpiredHolds,
  reserve,
  settle,
  type ActualUsage,
} from "./credit-engine.js";

let ctx: TestContext;
let ownerA: Session;
let storeA: string;
let ownerB: Session;
let storeB: string;
let platformOwner: Session;
let prisma: PrismaService;
const MODEL = `test-model-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;

const lines = [
  { category: "LLM_INPUT_TOKENS" as const, maxUnits: 1000n },
  { category: "LLM_OUTPUT_TOKENS" as const, maxUnits: 1000n },
];

const usage = [
  { category: "LLM_INPUT_TOKENS" as const, units: 100n },
  { category: "LLM_OUTPUT_TOKENS" as const, units: 100n },
];

async function wallet(s: Session) {
  return (await as(ctx, s).get("/wallet").expect(200)).body as {
    balanceMinor: number;
    heldMinor: number;
    availableMinor: number;
  };
}

async function topUp(s: Session) {
  const t = await as(ctx, s)
    .post("/wallet/topups", {
      mode: "SIMULATED_QR",
      amountMinor: 10_000,
      idempotencyKey: randomUUID(),
    })
    .expect(201);
  await as(ctx, s).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(200);
}

async function q(
  merchantId: string,
  sql: string,
  params: unknown[] = [],
): Promise<Array<Record<string, unknown>>> {
  const client = ctx.owner;
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    const res = await client.query(sql, params);
    await client.query("COMMIT");
    return res.rows;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

const inTenant = <T>(storeId: string, fn: Parameters<PrismaService["withTenant"]>[1]): Promise<T> =>
  prisma.withTenant(storeId, fn) as Promise<T>;

const reserveIn = (storeId: string, options: { holdMinutes?: number } = {}) =>
  inTenant<Awaited<ReturnType<typeof reserve>>>(storeId, (tx) =>
    reserve(tx, storeId, {
      callKey: randomUUID(),
      provider: "test",
      model: MODEL,
      lines,
      ...options,
    }),
  );

const settleIn = (storeId: string, holdId: string, providerCallId: string | null) =>
  inTenant<Awaited<ReturnType<typeof settle>>>(storeId, (tx) =>
    settle(tx, storeId, holdId, usage, providerCallId),
  );

const runExpiry = (storeId: string) =>
  inTenant<Awaited<ReturnType<typeof releaseExpiredHolds>>>(storeId, async (tx) => {
    const w = await lockWallet(tx, storeId);
    return releaseExpiredHolds(tx, storeId, w.id);
  });

beforeAll(async () => {
  ctx = await startApp();
  prisma = ctx.app.get(PrismaService);
  ({ session: ownerA, storeId: storeA } = await ownerWithStore(ctx, uniqueEmail("cr-a"), "ร้าน A"));
  ({ session: ownerB, storeId: storeB } = await ownerWithStore(ctx, uniqueEmail("cr-b"), "ร้าน B"));
  platformOwner = await register(ctx, uniqueEmail("cr-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [platformOwner.userId],
  );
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
  await topUp(ownerA);
  await topUp(ownerB);
});

afterAll(async () => {
  await ctx.close();
});

describe("credit regressions", () => {
  it.each([
    ["missing category", [{ category: "LLM_INPUT_TOKENS", units: 100n }]],
    [
      "negative units",
      [
        { category: "LLM_INPUT_TOKENS", units: -1n },
        { category: "LLM_OUTPUT_TOKENS", units: 100n },
      ],
    ],
    ["unexpected category", [...usage, { category: "EMBEDDING_TOKENS", units: 1n }]],
    ["repeated category", [...usage, { category: "LLM_INPUT_TOKENS", units: 100n }]],
  ] as [string, ActualUsage[]][])(
    "%s retains the conservative hold without fabricating billable units",
    async (_name, actual) => {
      const h = await reserveIn(storeA);
      const before = await wallet(ownerA);
      const callId = randomUUID();
      const result = await prisma.withTenant(storeA, (tx) =>
        settle(tx, storeA, h.holdId, actual, callId),
      );
      expect(result.chargeMinor).toBe(0n);
      expect(await wallet(ownerA)).toEqual(before);
      expect(
        await q(
          storeA,
          "SELECT h.state, u.status FROM credit_holds h JOIN usage_records u ON u.hold_id=h.id WHERE h.id=$1",
          [h.holdId],
        ),
      ).toEqual([{ state: "HELD", status: "PENDING_RECONCILIATION" }]);
      expect((await settleIn(storeA, h.holdId, callId)).chargeMinor).toBe(2n);
    },
  );

  it("reported usage above the bound charges at most the hold and flags reconciliation", async () => {
    const h = await reserveIn(storeA);
    const before = await wallet(ownerA);
    const result = await prisma.withTenant(storeA, (tx) =>
      settle(
        tx,
        storeA,
        h.holdId,
        [
          { category: "LLM_INPUT_TOKENS", units: 2000n },
          { category: "LLM_OUTPUT_TOKENS", units: 2000n },
        ],
        randomUUID(),
      ),
    );
    expect(result).toMatchObject({ chargeMinor: 9n, exceededBound: true });
    expect(await wallet(ownerA)).toMatchObject({
      balanceMinor: before.balanceMinor - 9,
      heldMinor: before.heldMinor - 9,
    });
    expect(
      await q(storeA, "SELECT status FROM usage_records WHERE hold_id=$1", [h.holdId]),
    ).toEqual([{ status: "PENDING_RECONCILIATION" }]);
  });

  it("explicitly reported zero usage releases the hold without a charge", async () => {
    const before = await wallet(ownerA);
    const h = await reserveIn(storeA);
    const result = await prisma.withTenant(storeA, (tx) =>
      settle(
        tx,
        storeA,
        h.holdId,
        [
          { category: "LLM_INPUT_TOKENS", units: 0n },
          { category: "LLM_OUTPUT_TOKENS", units: 0n },
        ],
        randomUUID(),
      ),
    );
    expect(result.chargeMinor).toBe(0n);
    expect(await wallet(ownerA)).toEqual(before);
  });

  it("a provider call id already recorded in ANOTHER store recovers the transaction without a second charge", async () => {
    const callId = `dup-${randomUUID()}`;

    const holdA = await reserveIn(storeA);
    const settledA = await settleIn(storeA, holdA.holdId, callId);
    expect(settledA.chargeMinor).toBeGreaterThan(0n);

    const holdB = await reserveIn(storeB);
    const settledB = await settleIn(storeB, holdB.holdId, callId);
    expect(settledB.chargeMinor).toBe(0n);

    const rowsB = await q(
      storeB,
      "SELECT status, provider_call_id FROM usage_records WHERE hold_id = $1",
      [holdB.holdId],
    );
    expect(rowsB).toEqual([{ status: "PENDING_RECONCILIATION", provider_call_id: null }]);

    const rowsA = await q(
      storeA,
      "SELECT status, provider_call_id FROM usage_records WHERE hold_id = $1",
      [holdA.holdId],
    );
    expect(rowsA).toEqual([{ status: "SETTLED", provider_call_id: callId }]);

    const wB = await wallet(ownerB);
    expect(wB.heldMinor).toBe(0);
    expect(wB.balanceMinor).toBe(10_000);
    const retry = await settleIn(storeB, holdB.holdId, callId);
    expect(retry).toMatchObject({ chargeMinor: 0n, alreadySettled: true });
  });

  it("the same duplicate inside one store is handled the same way", async () => {
    const callId = `same-${randomUUID()}`;

    const first = await reserveIn(storeA);
    const settledFirst = await settleIn(storeA, first.holdId, callId);
    expect(settledFirst.chargeMinor).toBeGreaterThan(0n);

    const second = await reserveIn(storeA);
    const settledSecond = await settleIn(storeA, second.holdId, callId);
    expect(settledSecond.chargeMinor).toBe(0n);

    const rowsFirst = await q(
      storeA,
      "SELECT status, provider_call_id FROM usage_records WHERE hold_id = $1",
      [first.holdId],
    );
    expect(rowsFirst).toEqual([{ status: "SETTLED", provider_call_id: callId }]);

    const rowsSecond = await q(
      storeA,
      "SELECT status, provider_call_id FROM usage_records WHERE hold_id = $1",
      [second.holdId],
    );
    expect(rowsSecond).toEqual([{ status: "PENDING_RECONCILIATION", provider_call_id: null }]);

    expect((await wallet(ownerA)).heldMinor).toBe(0);
  });

  it("concurrent cross-store duplicate settlements charge only one wallet and preserve each ledger", async () => {
    const beforeA = await wallet(ownerA);
    const beforeB = await wallet(ownerB);
    const a = await reserveIn(storeA);
    const b = await reserveIn(storeB);
    const callId = `concurrent-${randomUUID()}`;
    const results = await Promise.all([
      settleIn(storeA, a.holdId, callId),
      settleIn(storeB, b.holdId, callId),
    ]);
    expect(results.map((r) => r.chargeMinor).sort()).toEqual([0n, 2n]);
    const afterA = await wallet(ownerA);
    const afterB = await wallet(ownerB);
    expect(
      beforeA.balanceMinor + beforeB.balanceMinor - afterA.balanceMinor - afterB.balanceMinor,
    ).toBe(2);
    expect(afterA.heldMinor).toBe(beforeA.heldMinor);
    expect(afterB.heldMinor).toBe(beforeB.heldMinor);
    for (const storeId of [storeA, storeB]) {
      await prisma.withTenant(storeId, async (tx) => {
        const w = await tx.creditWallet.findFirstOrThrow({ where: { merchantId: storeId } });
        const entries = await tx.creditLedger.aggregate({
          where: { merchantId: storeId },
          _sum: { balanceDelta: true, heldDelta: true },
        });
        expect(w.balanceMinor).toBe(entries._sum.balanceDelta);
        expect(w.heldMinor).toBe(entries._sum.heldDelta);
        expect(
          await tx.usageRecord.count({
            where: { merchantId: storeId === storeA ? storeB : storeA },
          }),
        ).toBe(0);
      });
    }
  });

  it("concurrent retries of one hold produce one charge and one release", async () => {
    const before = await wallet(ownerA);
    const h = await reserveIn(storeA);
    const id = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => settleIn(storeA, h.holdId, id)),
    );
    expect(results.filter((r) => !r.alreadySettled)).toHaveLength(1);
    expect(results.every((r) => r.chargeMinor === 2n)).toBe(true);
    expect(await wallet(ownerA)).toMatchObject({
      balanceMinor: before.balanceMinor - 2,
      heldMinor: before.heldMinor,
    });
    expect(
      await q(
        storeA,
        "SELECT kind, count(*)::int AS n FROM credit_ledger_entries WHERE hold_id = $1 GROUP BY kind ORDER BY kind",
        [h.holdId],
      ),
    ).toEqual([
      { kind: "CHARGE", n: 1 },
      { kind: "HOLD", n: 1 },
      { kind: "HOLD_RELEASE", n: 1 },
    ]);
  });

  it("release racing settlement closes the hold once without inconsistent ledger effects", async () => {
    const before = await wallet(ownerA);
    const h = await reserveIn(storeA);
    await Promise.all([
      settleIn(storeA, h.holdId, randomUUID()),
      prisma.withTenant(storeA, (tx) => release(tx, storeA, h.holdId)),
    ]);
    const after = await wallet(ownerA);
    expect(after.heldMinor).toBe(before.heldMinor);
    expect([0, 2]).toContain(before.balanceMinor - after.balanceMinor);
    const retry = await settleIn(storeA, h.holdId, null);
    expect(retry.alreadySettled).toBe(true);
    expect(BigInt(before.balanceMinor - after.balanceMinor)).toBe(retry.chargeMinor);
  });

  it("foreign hold settlement and release are denied without wallet effects", async () => {
    const h = await reserveIn(storeB);
    const beforeA = await wallet(ownerA);
    const beforeB = await wallet(ownerB);
    await expect(settleIn(storeA, h.holdId, randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(
      prisma.withTenant(storeA, (tx) => release(tx, storeA, h.holdId)),
    ).rejects.toMatchObject({ status: 404 });
    expect(await wallet(ownerA)).toEqual(beforeA);
    expect(await wallet(ownerB)).toEqual(beforeB);
    await prisma.withTenant(storeB, (tx) => release(tx, storeB, h.holdId));
  });

  it("an unexpected failure rolls back usage, lines, wallet and ledger and can be retried", async () => {
    const h = await reserveIn(storeA);
    const before = await wallet(ownerA);
    const callId = randomUUID();
    await expect(
      prisma.withTenant(storeA, async (tx) => {
        await settle(tx, storeA, h.holdId, usage, callId);
        throw new Error("injected failure after settlement");
      }),
    ).rejects.toThrow("injected failure after settlement");
    expect(await wallet(ownerA)).toEqual(before);
    expect(
      await q(
        storeA,
        "SELECT status, provider_call_id, charge_minor::text FROM usage_records WHERE hold_id = $1",
        [h.holdId],
      ),
    ).toEqual([{ status: "PENDING", provider_call_id: null, charge_minor: "0" }]);
    expect(
      await q(storeA, "SELECT kind FROM credit_ledger_entries WHERE hold_id = $1", [h.holdId]),
    ).toEqual([{ kind: "HOLD" }]);
    expect((await settleIn(storeA, h.holdId, callId)).chargeMinor).toBe(2n);
  });

  it("null provider IDs remain independent calls rather than duplicates", async () => {
    const a = await reserveIn(storeA);
    const b = await reserveIn(storeA);
    expect((await settleIn(storeA, a.holdId, null)).chargeMinor).toBe(2n);
    expect((await settleIn(storeA, b.holdId, null)).chargeMinor).toBe(2n);
  });

  it("expiry frees credit before the next reservation checks available balance", async () => {
    const before = await wallet(ownerB);
    const largeLines = [
      {
        category: "LLM_INPUT_TOKENS" as const,
        maxUnits: BigInt(Math.floor(before.availableMinor / 3)) * 1000n,
      },
    ];
    const create = () =>
      prisma.withTenant(storeB, (tx) =>
        reserve(tx, storeB, {
          callKey: randomUUID(),
          provider: "test",
          model: MODEL,
          lines: largeLines,
        }),
      );
    const old = await create();
    await q(
      storeB,
      "UPDATE credit_holds SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [old.holdId],
    );
    const next = await create();
    expect(next.maximumMinor).toBe(old.maximumMinor);
    await prisma.withTenant(storeB, (tx) => release(tx, storeB, next.holdId));
  });

  it("an indeterminate result cannot overtake a wallet-locked expiry decision", async () => {
    const h = await reserveIn(storeB);
    let marker: Promise<void> | undefined;
    let markerPid = 0;
    let markerDone = false;
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    try {
      await prisma.withTenant(storeB, async (tx) => {
        await lockWallet(tx, storeB);
        marker = prisma
          .withTenant(storeB, async (other) => {
            const [row] = await other.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
            markerPid = row!.pid;
            ready();
            await markIndeterminate(other, storeB, h.holdId);
          })
          .finally(() => {
            markerDone = true;
          });
        await started;
        let waiting = false;
        const deadline = Date.now() + 3000;
        while (!markerDone && !waiting && Date.now() < deadline) {
          const result = await ctx.owner.query<{ waiting: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted) AS waiting",
            [markerPid],
          );
          waiting = result.rows[0]!.waiting;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(markerDone).toBe(false);
        expect(waiting).toBe(true);
      });
    } finally {
      await marker;
    }
    await q(
      storeB,
      "UPDATE credit_holds SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [h.holdId],
    );
    expect(await runExpiry(storeB)).toBe(0);
    await prisma.withTenant(storeB, (tx) => release(tx, storeB, h.holdId));
  });

  it("a rejected provider call releases the whole hold", async () => {
    const hold = await reserveIn(storeA);
    const released = await inTenant<boolean>(storeA, (tx) => release(tx, storeA, hold.holdId));
    expect(released).toBe(true);

    expect((await wallet(ownerA)).heldMinor).toBe(0);
    const rows = await q(storeA, "SELECT status FROM usage_records WHERE hold_id = $1", [
      hold.holdId,
    ]);
    expect(rows).toEqual([{ status: "NO_CHARGE" }]);
  });

  it("an indeterminate call keeps its hold for reconciliation and expiry does not release it", async () => {
    const hold = await reserveIn(storeA, { holdMinutes: 1 });
    await inTenant<unknown>(storeA, (tx) => markIndeterminate(tx, storeA, hold.holdId));

    await q(
      storeA,
      "UPDATE credit_holds SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [hold.holdId],
    );

    const releasedCount = await runExpiry(storeA);
    expect(releasedCount).toBe(0);

    const holdRows = await q(storeA, "SELECT state FROM credit_holds WHERE id = $1", [hold.holdId]);
    expect(holdRows).toEqual([{ state: "HELD" }]);

    const usageRows = await q(storeA, "SELECT status FROM usage_records WHERE hold_id = $1", [
      hold.holdId,
    ]);
    expect(usageRows).toEqual([{ status: "PENDING_RECONCILIATION" }]);
  });

  it("a call that never reports (process died) is released when its hold expires", async () => {
    const before = await wallet(ownerA);
    const hold = await reserveIn(storeA);

    await q(
      storeA,
      "UPDATE credit_holds SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [hold.holdId],
    );

    const releasedCount = await runExpiry(storeA);
    expect(releasedCount).toBe(1);

    const holdRows = await q(storeA, "SELECT state FROM credit_holds WHERE id = $1", [hold.holdId]);
    expect(holdRows).toEqual([{ state: "RELEASED" }]);

    const usageRows = await q(storeA, "SELECT status FROM usage_records WHERE hold_id = $1", [
      hold.holdId,
    ]);
    expect(usageRows).toEqual([{ status: "NO_CHARGE" }]);

    expect((await wallet(ownerA)).heldMinor).toBe(before.heldMinor);
  });
});
