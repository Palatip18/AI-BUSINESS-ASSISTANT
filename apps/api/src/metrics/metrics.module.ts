import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { MetricsInterceptor } from "./track.js";
import { HealthProbeService } from "./health-probe.service.js";
import { MetricsService } from "./metrics.service.js";

@Global()
@Module({
  providers: [
    MetricsService,
    HealthProbeService,
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
  ],
  exports: [MetricsService],
})
export class MetricsModule {}
