import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER } from "@nestjs/core";
import { DatabaseExceptionFilter } from "./common/prisma-exception.filter.js";
import { validateEnv } from "./config/env.js";
import { AuthModule } from "./auth/auth.module.js";
import { BillingModule } from "./billing/billing.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { InventoryModule } from "./inventory/inventory.module.js";
import { LineModule } from "./line/line.module.js";
import { AiProviderModule } from "./ai/ai-provider.module.js";
import { KnowledgeModule } from "./knowledge/knowledge.module.js";
import { AssistantModule } from "./assistant/assistant.module.js";
import { DashboardModule } from "./dashboard/dashboard.module.js";
import { ReportsModule } from "./reports/reports.module.js";
import { MetricsModule } from "./metrics/metrics.module.js";
import { OrdersModule } from "./orders/orders.module.js";
import { StorageModule } from "./storage/storage.module.js";
import { PlatformModule } from "./platform/platform.module.js";
import { StoreModule } from "./store/store.module.js";
import { HealthController } from "./health/health.controller.js";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ["../../.env"],
      validate: validateEnv,
    }),
    DatabaseModule,
    MetricsModule,
    AuthModule,
    StoreModule,
    PlatformModule,
    InventoryModule,
    StorageModule,
    OrdersModule,
    BillingModule,
    LineModule,
    AiProviderModule,
    KnowledgeModule,
    AssistantModule,
    DashboardModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: DatabaseExceptionFilter }],
})
export class AppModule {}
