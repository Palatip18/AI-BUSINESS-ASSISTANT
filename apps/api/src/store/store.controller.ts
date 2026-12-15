import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import {
  type Actor,
  Authenticated,
  CurrentActor,
  type StoreActor,
  StoreRoles,
} from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { StoreService, type StoreSettingsUpdate, type StoreSettingsView } from "./store.service.js";
import { Track } from "../metrics/track.js";

const money = z.number().int().min(0).max(1_000_000_000_00).nullable();
const policy = z.string().trim().max(4000).nullable();

const settingsBody = z
  .object({
    storeName: z.string().trim().min(1).max(80),
    holdMinutes: z.number().int().min(5).max(120),
    salesPolicy: policy,
    paymentPolicy: policy,
    shippingPolicy: policy,
    shippingFeeMinor: money,
    freeShippingMinSubtotalMinor: money,
    bankInstruction: z.string().trim().max(1000).nullable(),
  })
  .strict()
  .refine((s) => s.freeShippingMinSubtotalMinor === null || s.shippingFeeMinor !== null, {
    message: "a free-shipping threshold needs a shipping fee",
    path: ["freeShippingMinSubtotalMinor"],
  });

const inviteBody = z.object({ email: z.email().max(254) }).strict();
const acceptBody = z.object({ token: z.string().min(20).max(200) }).strict();
const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.iso.datetime().optional(),
});

@ApiTags("store")
@Controller()
export class StoreController {
  constructor(private readonly store: StoreService) {}

  @StoreRoles("OWNER", "STAFF")
  @Get("store/settings")
  settings(@CurrentActor() actor: StoreActor): Promise<StoreSettingsView> {
    return this.store.getSettings(actor);
  }

  @StoreRoles("OWNER")
  @Track("STORE_SETTINGS_UPDATE")
  @Put("store/settings")
  updateSettings(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(settingsBody)) body: StoreSettingsUpdate,
  ): Promise<StoreSettingsView> {
    return this.store.updateSettings(actor, body);
  }

  @StoreRoles("OWNER")
  @Get("store/members")
  members(@CurrentActor() actor: StoreActor) {
    return this.store.listMembers(actor);
  }

  @StoreRoles("OWNER")
  @Track("STAFF_REVOKE")
  @Post("store/members/:id/revoke")
  @HttpCode(204)
  async revokeMember(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.store.revokeMember(actor, id);
  }

  @StoreRoles("OWNER")
  @Get("store/invitations")
  invitations(@CurrentActor() actor: StoreActor) {
    return this.store.listInvitations(actor);
  }

  @StoreRoles("OWNER")
  @Track("STAFF_INVITE")
  @Post("store/invitations")
  invite(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(inviteBody)) body: { email: string },
  ) {
    return this.store.invite(actor, body.email);
  }

  @StoreRoles("OWNER")
  @Post("store/invitations/:id/revoke")
  @HttpCode(204)
  async revokeInvitation(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.store.revokeInvitation(actor, id);
  }

  /** Accepted by the signed-in invitee (any scope; the service enforces "no current role"). */
  @Authenticated()
  @Track("STAFF_INVITE_ACCEPT")
  @Post("invitations/accept")
  accept(@CurrentActor() actor: Actor, @Body(new ZodBody(acceptBody)) body: { token: string }) {
    return this.store.acceptInvitation(actor, body.token);
  }

  @StoreRoles("OWNER")
  @Get("store/audit")
  audit(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    const q = new ZodBody(auditQuery).transform(raw);
    return this.store.auditHistory(actor, q.limit, q.before ? new Date(q.before) : undefined);
  }
}
