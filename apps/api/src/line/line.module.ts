import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";
import { LINE_CLIENT, LiveLineClient, MockLineClient } from "./line-client.js";
import { LineController } from "./line.controller.js";
import { LineService } from "./line.service.js";

@Module({
  controllers: [LineController],
  providers: [
    LineService,
    {
      provide: LINE_CLIENT,
      inject: [ConfigService],
      // MOCK in development/tests; LIVE only when explicitly configured (and required in production).
      useFactory: (config: ConfigService<Env, true>) =>
        config.get("LINE_PROVIDER", { infer: true }) === "live"
          ? new LiveLineClient()
          : new MockLineClient(),
    },
  ],
  exports: [LineService, LINE_CLIENT],
})
export class LineModule {}
