import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { withSerializedTransactions } from "./serialized-adapter.js";
import { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { Env } from "../config/env.js";

export type TenantTx = Prisma.TransactionClient;

/**
 * Pin every application session to UTC. The Prisma pg adapter misreads timestamptz values rendered with a
 * non-UTC offset (measured: +7 h skew when the server's TimeZone is Asia/Bangkok). Business time zones are
 * handled explicitly (store timezone settings), never through the session time zone.
 */
export const PG_SESSION_OPTIONS = "-c TimeZone=UTC";

/** PostgreSQL deadlock (40P01) or serialization failure (40001), as surfaced by Prisma or the driver. */
export function isRetryableConflict(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") return true;
  const cause = (e as { cause?: { code?: unknown; message?: unknown } } | null)?.cause;
  const parts = [e instanceof Error ? e.message : "", cause?.code, cause?.message].filter(
    (x) => typeof x === "string",
  );
  const text = parts.join(" ");
  return /40P01|40001|deadlock detected|could not serialize/i.test(text);
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: ConfigService<Env, true>) {
    super({
      // One statement at a time per transaction (see serialized-adapter.ts for the root cause).
      adapter: withSerializedTransactions(
        new PrismaPg({
          connectionString: config.get("DATABASE_URL", { infer: true }),
          options: PG_SESSION_OPTIONS,
        }),
      ),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Runs `fn` in one transaction whose row-level-security context is `merchantId`.
   * The merchant ID must come from server-side authorization, never from client input.
   */
  async withTenant<T>(merchantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    // A deadlock or serialization failure rolls the whole transaction back, so retrying it is safe.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.merchant_id', ${merchantId}, true)`;
          return fn(tx);
        });
      } catch (e) {
        if (attempt >= 3 || !isRetryableConflict(e)) throw e;
        await new Promise((r) => setTimeout(r, 20 * attempt + Math.random() * 30));
      }
    }
  }

  /**
   * Runs `fn` in one transaction that may read only the sales channel whose webhook binding matches
   * (row-level-security policy `webhook_binding_lookup`). Used before the tenant is known.
   */
  withWebhookBinding<T>(webhookBinding: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.webhook_binding', ${webhookBinding}, true)`;
      return fn(tx);
    });
  }

  /** Read platform audit entries (policy `platform_audit_read`). Call only after authorizing a Platform Owner. */
  withPlatformAuditRead<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.platform_audit', 'on', true)`;
      return fn(tx);
    });
  }
}
