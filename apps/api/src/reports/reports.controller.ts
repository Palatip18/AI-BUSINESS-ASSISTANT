import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentActor, type StoreActor, StoreRoles } from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { Track } from "../metrics/track.js";
import { ReportsService } from "./reports.service.js";

const scheduleBody = z
  .object({
    enabled: z.boolean(),
    deliveryEnabled: z.boolean(),
    localTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    timezone: z.string().trim().min(1).max(64).default("Asia/Bangkok"),
    maxSendsPerRun: z.number().int().min(1).max(20).default(5),
  })
  .strict();
const recipientBody = z
  .object({
    memberId: z.uuid(),
    lineUserId: z.string().regex(/^U[0-9a-f]{32}$/, "a LINE Messaging API userId (U + 32 hex)"),
    displayLabel: z.string().trim().max(60).nullable().default(null),
  })
  .strict();

@ApiTags("reports")
@Controller("store/reports")
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @StoreRoles("OWNER", "STAFF")
  @Get()
  list(@CurrentActor() actor: StoreActor) {
    return this.reports.list(actor);
  }

  @StoreRoles("OWNER")
  @Get("schedule")
  schedule(@CurrentActor() actor: StoreActor) {
    return this.reports.getSchedule(actor);
  }

  @StoreRoles("OWNER")
  @Put("schedule")
  setSchedule(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(scheduleBody)) body: z.infer<typeof scheduleBody>,
  ) {
    return this.reports.setSchedule(actor, body);
  }

  @StoreRoles("OWNER")
  @Post("recipients")
  addRecipient(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(recipientBody)) body: z.infer<typeof recipientBody>,
  ) {
    return this.reports.addRecipient(actor, body);
  }

  @StoreRoles("OWNER", "STAFF")
  @Post("recipients/:id/link-code")
  linkCode(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.createLinkCode(actor, id);
  }

  @StoreRoles("OWNER")
  @Delete("recipients/:id")
  @HttpCode(204)
  async removeRecipient(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    await this.reports.removeRecipient(actor, id);
  }

  @StoreRoles("OWNER", "STAFF")
  @Track("REPORT_ON_DEMAND", "SCHEDULER")
  @Post("generate")
  generate(@CurrentActor() actor: StoreActor) {
    return this.reports.generateNow(actor);
  }

  @StoreRoles("OWNER", "STAFF")
  @Get(":id")
  get(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.get(actor, id);
  }
}
