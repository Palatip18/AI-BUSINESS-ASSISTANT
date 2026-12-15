// Rebuilds the isolated test database from migrations before database tests run.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import pg from "pg";

config({ path: "../../.env", quiet: true });

const target = (u) => {
  const x = new URL(u);
  return { host: x.hostname, port: x.port || "5432", db: x.pathname.slice(1) };
};

/** Refuses anything but a dedicated *_test database shared by both test URLs and distinct from dev. */
function assertIsolatedTestTarget(migrationUrl, runtimeUrl) {
  if (process.env.NODE_ENV === "production") throw new Error("refusing to run in production");
  const m = target(migrationUrl);
  const r = target(runtimeUrl);
  if (!m.db.endsWith("_test")) throw new Error(`refusing to reset non-test database "${m.db}"`);
  if (m.host !== r.host || m.port !== r.port || m.db !== r.db) {
    throw new Error(
      "TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL must point at the same database",
    );
  }
  for (const other of [process.env.DATABASE_URL, process.env.MIGRATION_DATABASE_URL]) {
    if (!other) continue;
    const o = target(other);
    if (o.host === m.host && o.port === m.port && o.db === m.db) {
      throw new Error("test database must differ from the development database");
    }
  }
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(m.host);
  if (!local && process.env.ALLOW_REMOTE_TEST_DB !== "1") {
    throw new Error(
      `refusing to reset remote test database on ${m.host} (set ALLOW_REMOTE_TEST_DB=1 to allow)`,
    );
  }
}

export default async function setup() {
  const url = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!url || !process.env.TEST_DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL must be set");
  }
  assertIsolatedTestTarget(url, process.env.TEST_DATABASE_URL);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // Drop schema objects owned by the migration role; extensions (owned by the provisioning role) stay.
    await client.query(`DO $$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
          EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', r.tablename);
        END LOOP;
        FOR r IN SELECT p.oid::regprocedure AS fn FROM pg_proc p
                 JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public'
                   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP
          EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', r.fn);
        END LOOP;
      END $$`);
  } finally {
    await client.end();
  }
  const prismaCli = fileURLToPath(new URL("./node_modules/prisma/build/index.js", import.meta.url));
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    stdio: "inherit",
    env: { ...process.env, MIGRATION_DATABASE_URL: url },
  });
}
