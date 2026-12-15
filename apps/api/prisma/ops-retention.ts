/**
 * Bounded retention for operational metrics (NFR-06). Run by operations/scheduler as the schema owner:
 *   pnpm --filter api ops:retention
 * OPS_RETENTION_DAYS (default 30, Data Dictionary) for operational attempts, HEALTH_RETENTION_DAYS (default 30) for health observations.
 */
import { config } from "dotenv";
import pg from "pg";

config({ path: "../../.env", quiet: true });

const days = (name: string, fallback: number) => {
  const v = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(v) || v < 1 || v > 3650) throw new Error(`${name} must be 1..3650`);
  return v;
};

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: url, options: "-c TimeZone=UTC" });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.ops_retention', 'on', true)");
    const ops = await client.query(
      "DELETE FROM operational_attempts WHERE observed_at < now() - make_interval(days => $1)",
      [days("OPS_RETENTION_DAYS", 30)],
    );
    const health = await client.query(
      "DELETE FROM service_health_observations WHERE observed_at < now() - make_interval(days => $1)",
      [days("HEALTH_RETENTION_DAYS", 30)],
    );
    await client.query("COMMIT");
    console.log(
      `retention: removed ${ops.rowCount ?? 0} operational attempts, ${health.rowCount ?? 0} health observations`,
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : "retention failed");
  process.exitCode = 1;
});
