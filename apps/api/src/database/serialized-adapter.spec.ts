import { serializeTransaction } from "./serialized-adapter.js";

/** A fake transaction that records overlap the way pg 8 would warn about it. */
function fakeTx() {
  let running = 0;
  let maxConcurrent = 0;
  const order: string[] = [];
  const call = async (sql: string, fail = false) => {
    running += 1;
    maxConcurrent = Math.max(maxConcurrent, running);
    await new Promise((r) => setTimeout(r, 5));
    order.push(sql);
    running -= 1;
    if (fail) throw new Error("boom");
    return sql;
  };
  return {
    tx: {
      queryRaw: (q: { sql: string }) => call(q.sql, q.sql === "FAIL"),
      executeRaw: async (q: { sql: string }) => (await call(q.sql)).length,
      commit: () => Promise.resolve("committed"),
    },
    stats: () => ({ maxConcurrent, order }),
  };
}

describe("serializeTransaction (pg client.query overlap regression)", () => {
  it("runs parallel calls of one transaction one at a time, in order", async () => {
    const { tx, stats } = fakeTx();
    const s = serializeTransaction(tx);
    await Promise.all([
      s.queryRaw({ sql: "a" }),
      s.queryRaw({ sql: "b" }),
      s.executeRaw({ sql: "c" }),
    ]);
    expect(stats()).toEqual({ maxConcurrent: 1, order: ["a", "b", "c"] });
  });

  it("keeps going after a failed statement and passes other members through", async () => {
    const { tx, stats } = fakeTx();
    const s = serializeTransaction(tx);
    const results = await Promise.allSettled([
      s.queryRaw({ sql: "FAIL" }),
      s.queryRaw({ sql: "after" }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"]);
    expect(stats().maxConcurrent).toBe(1);
    await expect(s.commit()).resolves.toBe("committed");
  });
});
