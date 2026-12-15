import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import {
  type Actor,
  Authenticated,
  CurrentActor,
  type PlatformActor,
  PlatformRoles,
} from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { PlatformService } from "./platform.service.js";

const inviteBody = z.object({ email: z.email().max(254) }).strict();
const acceptBody = z.object({ token: z.string().min(20).max(200) }).strict();
const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.iso.datetime().optional(),
});

@ApiTags("platform")
@Controller()
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @PlatformRoles("PLATFORM_OWNER", "PLATFORM_STAFF")
  @Get("platform/stores")
  stores(@Query() raw: Record<string, string>) {
    const q = new ZodBody(pageQuery).transform(raw);
    return this.platform.storeDirectory(q.limit, q.before ? new Date(q.before) : undefined);
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Get("platform/staff")
  staff() {
    return this.platform.listStaff();
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Post("platform/staff/:id/revoke")
  @HttpCode(204)
  async revokeStaff(
    @CurrentActor() actor: PlatformActor,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.platform.revokeStaff(actor, id);
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Get("platform/invitations")
  invitations() {
    return this.platform.listInvitations();
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Post("platform/invitations")
  invite(
    @CurrentActor() actor: PlatformActor,
    @Body(new ZodBody(inviteBody)) body: { email: string },
  ) {
    return this.platform.invite(actor, body.email);
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Post("platform/invitations/:id/revoke")
  @HttpCode(204)
  async revokeInvitation(
    @CurrentActor() actor: PlatformActor,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.platform.revokeInvitation(actor, id);
  }

  @Authenticated()
  @Post("platform-invitations/accept")
  accept(@CurrentActor() actor: Actor, @Body(new ZodBody(acceptBody)) body: { token: string }) {
    return this.platform.acceptInvitation(actor, body.token);
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Get("platform/audit")
  audit(@Query() raw: Record<string, string>) {
    const q = new ZodBody(pageQuery).transform(raw);
    return this.platform.auditHistory(q.limit, q.before ? new Date(q.before) : undefined);
  }
}
