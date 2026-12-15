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
import { CurrentActor, type StoreActor, StoreRoles } from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { Track } from "../metrics/track.js";
import { InboxService } from "./inbox.service.js";

const aiBody = z.object({ enabled: z.boolean() }).strict();
const takeoverBody = z.object({ takeover: z.boolean() }).strict();
const replyBody = z.object({ text: z.string().trim().min(1).max(2000) }).strict();
const resolveBody = z.object({ note: z.string().trim().min(1).max(1000) }).strict();
// AI_HANDOFF cases are opened only by the assistant; staff choose a business category.
const CASE_CATEGORIES = [
  "COMPLAINT",
  "PAYMENT_ISSUE",
  "SHIPPING_ISSUE",
  "REFUND_REQUEST",
  "OTHER",
] as const;
const caseBody = z
  .object({
    customerId: z.uuid(),
    conversationId: z.uuid().nullable().default(null),
    orderId: z.uuid().nullable().default(null),
    category: z.enum(CASE_CATEGORIES),
    reason: z.string().trim().min(1).max(60),
    customerReported: z.string().trim().max(500).nullable().default(null),
    verifiedSummary: z.string().trim().max(1000).nullable().default(null),
  })
  .strict();
const assignBody = z.object({ memberId: z.uuid().nullable() }).strict();
const caseQuery = z
  .object({
    status: z.enum(["OPEN", "RESOLVED"]).default("OPEN"),
    category: z.enum(["AI_HANDOFF", ...CASE_CATEGORIES]).optional(),
    assigned: z.enum(["me", "none"]).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  // FR-03.03 filters
  filter: z.enum(["all", "takeover", "openCase"]).default("all"),
  q: z.string().trim().max(60).optional(),
});

@ApiTags("inbox")
@Controller("store")
export class AssistantController {
  constructor(private readonly inbox: InboxService) {}

  @StoreRoles("OWNER")
  @Track("AI_TOGGLE")
  @Put("ai")
  setAi(@CurrentActor() actor: StoreActor, @Body(new ZodBody(aiBody)) body: { enabled: boolean }) {
    return this.inbox.setAi(actor, body.enabled);
  }

  @StoreRoles("OWNER", "STAFF")
  @Get("conversations")
  list(@CurrentActor() actor: StoreActor, @Query() q: Record<string, string>) {
    const p = new ZodBody(pageQuery).transform(q);
    return this.inbox.conversations(actor, p.page, p.pageSize, { filter: p.filter, q: p.q });
  }

  @StoreRoles("OWNER", "STAFF")
  @Get("conversations/:id")
  get(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.inbox.conversation(actor, id);
  }

  @StoreRoles("OWNER", "STAFF")
  @Post("conversations/:id/takeover")
  @HttpCode(200)
  takeover(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(takeoverBody)) body: { takeover: boolean },
  ) {
    return this.inbox.setTakeover(actor, id, body.takeover);
  }

  @StoreRoles("OWNER", "STAFF")
  @Track("STAFF_REPLY", "LINE")
  @Post("conversations/:id/messages")
  reply(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(replyBody)) body: { text: string },
  ) {
    return this.inbox.reply(actor, id, body.text);
  }

  @StoreRoles("OWNER", "STAFF")
  @Get("support-cases")
  cases(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    const q = caseQuery.parse(raw);
    return this.inbox.cases(actor, q);
  }

  @StoreRoles("OWNER", "STAFF")
  @Track("SUPPORT_CASE_CREATE")
  @Post("support-cases")
  createCase(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(caseBody)) body: z.infer<typeof caseBody>,
  ) {
    return this.inbox.createCase(actor, body);
  }

  @StoreRoles("OWNER", "STAFF")
  @Get("support-cases/:id/events")
  caseHistory(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.inbox.caseHistory(actor, id);
  }

  @StoreRoles("OWNER", "STAFF")
  @Post("support-cases/:id/assign")
  @HttpCode(200)
  assign(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(assignBody)) body: { memberId: string | null },
  ) {
    return this.inbox.assignCase(actor, id, body.memberId);
  }

  @StoreRoles("OWNER", "STAFF")
  @Post("support-cases/:id/notes")
  @HttpCode(200)
  note(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(resolveBody)) body: { note: string },
  ) {
    return this.inbox.noteCase(actor, id, body.note);
  }

  @StoreRoles("OWNER", "STAFF")
  @Post("support-cases/:id/reopen")
  @HttpCode(200)
  reopen(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.inbox.reopenCase(actor, id);
  }

  @StoreRoles("OWNER", "STAFF")
  @Post("support-cases/:id/resolve")
  @HttpCode(200)
  resolve(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(resolveBody)) body: { note: string },
  ) {
    return this.inbox.resolveCase(actor, id, body.note);
  }
}
