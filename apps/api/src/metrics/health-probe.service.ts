import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { MetricsService } from "./metrics.service.js";

/**
 * Periodic, read-only health observations (NFR-06, AC-35): no business mutation, no credits, no paid calls.
 * - POSTGRES: `SELECT 1` and pgvector presence, with latency.
 * - BACKEND: this process observing itself (an internal observer cannot prove a full outage; when the
 *   process or DB is down no new observation is written and the dashboard shows Unknown once stale).
 * External providers (OpenAI, LINE, R2) are observed only when configured, in their own modules.
 */
@Injectable()
export class HealthProbeService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly log = new Logger("HealthProbe");

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    const seconds = this.config.get("HEALTH_PROBE_SECONDS", { infer: true });
    if (seconds <= 0) return;
    void this.probe();
    this.timer = setInterval(() => void this.probe(), seconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async probe(): Promise<void> {
    const started = Date.now();
    try {
      const rows = await this.prisma.$queryRaw<{ vector: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS vector`;
      const latency = Date.now() - started;
      const ok = rows[0]?.vector === true;
      const validForMs =
        3 * this.config.get("HEALTH_PROBE_SECONDS", { infer: true }) * 1000 || 180_000;
      await this.metrics.observeHealth(
        "POSTGRESQL",
        ok ? "OPERATIONAL" : "DEGRADED",
        latency,
        ok ? null : "PGVECTOR_MISSING",
        {
          validForMs,
        },
      );
      await this.metrics.observeHealth("BACKEND", "OPERATIONAL", null, null, {
        source: "HEARTBEAT",
        validForMs,
      });
    } catch {
      // The database is unreachable, so this observation cannot be persisted; the dashboard turns Unknown.
      this.log.warn("database probe failed");
    }
  }
}
