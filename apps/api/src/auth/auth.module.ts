import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import type { Env } from "../config/env.js";
import { AuthController } from "./auth.controller.js";
import { AuthGuard } from "./auth.guard.js";
import { AuthService } from "./auth.service.js";
import { GoogleService } from "./google.service.js";

@Module({
  // In-memory rate limits: correct for one API instance. Several instances need a shared store (see docs).
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => [
        { name: "auth", ttl: 60_000, limit: config.get("AUTH_RATE_LIMIT", { infer: true }) },
      ],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, GoogleService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService],
})
export class AuthModule {}
