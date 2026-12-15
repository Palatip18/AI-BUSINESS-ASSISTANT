import { Controller, Get, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  CurrentActor,
  type PlatformActor,
  PlatformRoles,
  type StoreActor,
  StoreRoles,
} from "../auth/actor.js";
import { DashboardService } from "./dashboard.service.js";

@ApiTags("dashboard")
@Controller()
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** Own-store business and performance metrics; credits/charges only for the Store Owner (FR-08.01/11/13). */
  @StoreRoles("OWNER", "STAFF")
  @Get("store/dashboard")
  store(@CurrentActor() actor: StoreActor, @Query("from") from?: string, @Query("to") to?: string) {
    return this.dashboard.store(actor, from, to);
  }

  /** Platform operations and health; internal costs only for the Platform Owner (FR-08.10/13). */
  @PlatformRoles("PLATFORM_OWNER", "PLATFORM_STAFF")
  @Get("platform/dashboard")
  platform(
    @CurrentActor() actor: PlatformActor,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.dashboard.platform(actor, from, to);
  }
}
