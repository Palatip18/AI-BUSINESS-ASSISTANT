/**
 * NFR-02 integration test (real PostgreSQL TEST database only):
 * runs the real prisma/seed.ts twice as a child process against TEST_MIGRATION_DATABASE_URL, asserts key
 * table row counts are identical after the first and second run, and that the two seeded stores share
 * SKUs at different prices. The seed's DB-name guard is honoured: we refuse to run unless the target
 * database name ends in _test, and ALLOW_SEED is removed from the child environment.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startApp, type TestContext } from "../testing/http.js";

let ctx: TestContext;

const seedScript = fileURLToPath(new URL("../../prisma/seed.ts", import.meta.url));
const tsxCli = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));

const TENANT_TABLES = [
  "products",
  "product_variants",
  "orders",
  "customers",
  "conversations",
  "knowledge_documents",
  "knowledge_items",
] as const;

function dbName(url: string) {
  return new URL(url).pathname.slice(1);
}

function assertTestDatabase() {
  const migrationUrl = process.env.TEST_MIGRATION_DATABASE_URL;
  const runtimeUrl = process.env.TEST_DATABASE_URL;
  if (!migrationUrl || !runtimeUrl) {
    throw new Error("TEST_MIGRATION_DATABASE_URL and TEST_DATABASE_URL must be set");
  }
  const m = dbName(migrationUrl);
  const r = dbName(runtimeUrl);
  if (!m.endsWith("_test") || !r.endsWith("_test")) {
    throw new Error(`refusing to seed non-test database(s): "${m}" / "${r}"`);
  }
  if (new URL(migrationUrl).host !== new URL(runtimeUrl).host || m !== r) {
    throw new Error("TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL must target the same DB");
  }
  return migrationUrl;
}

function runSeed() {
  const migrationUrl = assertTestDatabase();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV === "production" ? "test" : (process.env.NODE_ENV ?? "test"),
    MIGRATION_DATABASE_URL: migrationUrl,
  };
  delete env.ALLOW_SEED;
  try {
    execFileSync(process.execPath, [tsxCli, seedScript], {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      env,
      stdio: "pipe",
      timeout: 120_000,
    });
  } catch (e) {
    const err = e as { stderr?: Buffer | string; stdout?: Buffer | string; message?: string };
    const stderr = String(err.stderr ?? "").trim();
    const stdout = String(err.stdout ?? "").trim();
    throw new Error(
      `prisma/seed.ts failed against the test database:\n${stderr || stdout || err.message}`,
    );
  }
}

async function merchantIds(): Promise<string[]> {
  const res = await ctx.owner.query("SELECT id::text AS id FROM merchants ORDER BY id");
  return (res.rows as { id: string }[]).map((r) => r.id);
}

async function tableCounts() {
  const ids = await merchantIds();
  const counts: Record<string, number> = { merchants: ids.length };
  for (const table of TENANT_TABLES) counts[table] = 0;

  for (const id of ids) {
    await ctx.owner.query("BEGIN");
    try {
      await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [id]);
      for (const table of TENANT_TABLES) {
        const res = await ctx.owner.query(`SELECT count(*)::int AS c FROM ${table}`);
        counts[table] = (counts[table] ?? 0) + Number((res.rows[0] as { c: number }).c);
      }
    } finally {
      await ctx.owner.query("COMMIT");
    }
  }
  return counts;
}

async function sharedSkuPrices() {
  const ids = await merchantIds();
  // sku -> merchantId -> priceMinor
  const bySku = new Map<string, Map<string, string>>();
  for (const id of ids) {
    await ctx.owner.query("BEGIN");
    try {
      await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [id]);
      const res = await ctx.owner.query(
        "SELECT sku, price_minor::text AS price FROM product_variants ORDER BY sku",
      );
      for (const row of res.rows as { sku: string; price: string }[]) {
        const m = bySku.get(row.sku) ?? new Map<string, string>();
        m.set(id, row.price);
        bySku.set(row.sku, m);
      }
    } finally {
      await ctx.owner.query("COMMIT");
    }
  }
  const shared: { sku: string; prices: string[] }[] = [];
  for (const [sku, perMerchant] of bySku) {
    const prices = new Set(perMerchant.values());
    if (perMerchant.size >= 2 && prices.size >= 2) {
      shared.push({ sku, prices: [...prices].sort() });
    }
  }
  return shared.sort((a, b) => a.sku.localeCompare(b.sku));
}

beforeAll(async () => {
  ctx = await startApp();
});

afterAll(async () => {
  await ctx.close();
});

describe("NFR-02 prisma seed is repeatable against the test database", () => {
  it("creates identical row counts on a second run and seeds overlapping SKUs with different prices", async () => {
    assertTestDatabase();

    runSeed();
    const first = await tableCounts();
    expect(first.merchants).toBeGreaterThanOrEqual(2);
    expect(first.products).toBeGreaterThan(0);
    expect(first.product_variants).toBeGreaterThan(0);
    expect(first.orders).toBeGreaterThan(0);
    expect(first.customers).toBeGreaterThan(0);
    expect(first.conversations).toBeGreaterThan(0);
    expect(first.knowledge_items).toBeGreaterThan(0);

    runSeed();
    const second = await tableCounts();
    expect(second).toEqual(first);

    // Seed fixtures: stores A and B share TEE-BLK-M and MUG-WHT-STD at different prices.
    const shared = await sharedSkuPrices();
    const sharedSkus = shared.map((s) => s.sku);
    expect(sharedSkus).toEqual(expect.arrayContaining(["TEE-BLK-M", "MUG-WHT-STD"]));
    for (const item of shared) {
      expect(item.prices).toHaveLength(2);
      expect(item.prices[0]).not.toBe(item.prices[1]);
    }
  }, 180_000);
});
