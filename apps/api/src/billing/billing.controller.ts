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
  CurrentActor,
  type PlatformActor,
  PlatformRoles,
  type StoreActor,
  StoreRoles,
} from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { Track } from "../metrics/track.js";
import { BillingService } from "./billing.service.js";

const CATEGORIES = [
  "LLM_INPUT_TOKENS",
  "LLM_OUTPUT_TOKENS",
  "EMBEDDING_TOKENS",
  "IMAGE_PROCESSING",
  "SLIP_CHECK",
] as const;

const topupBody = z
  .object({
    mode: z.enum(["SIMULATED_TRANSFER", "SIMULATED_QR"]),
    amountMinor: z.number().int().min(100).max(10_000_000),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
    evidenceId: z.uuid().nullable().default(null),
  })
  .strict();
const addonBody = z.object({ enabled: z.boolean() }).strict();
const reviewBody = z.object({ approve: z.boolean() }).strict();
const rateBody = z
  .object({
    provider: z
      .string()
      .trim()
      .regex(/^[a-z0-9._-]{1,40}$/),
    model: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._:-]{1,80}$/),
    category: z.enum(CATEGORIES),
    unit: z.string().trim().min(1).max(40),
    unitsPerPrice: z.number().int().min(1).max(1_000_000_000),
    priceMinor: z.number().int().min(0).max(100_000_000),
    effectiveFrom: z.iso.datetime(),
  })
  .strict();
const page = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const range = z
  .object({ from: z.iso.datetime(), to: z.iso.datetime() })
  .refine((r) => r.from < r.to, "from must be before to");

/** Wallet details and service charges are Store Owner only (SRS §3.2, FR-08.01). */
@ApiTags("wallet")
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @StoreRoles("OWNER")
  @Get("wallet")
  wallet(@CurrentActor() actor: StoreActor) {
    return this.billing.wallet(actor);
  }

  @StoreRoles("OWNER")
  @Get("wallet/ledger")
  ledger(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    const q = new ZodBody(page).transform(raw);
    return this.billing.ledger(actor, q.page, q.pageSize);
  }

  @StoreRoles("OWNER")
  @Get("wallet/usage")
  usage(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    // Default: the last 30 days.
    if (!raw.from && !raw.to) {
      const to = new Date();
      return this.billing.usage(actor, new Date(to.getTime() - 30 * 86_400_000), to);
    }
    const q = new ZodBody(range).transform(raw);
    return this.billing.usage(actor, new Date(q.from), new Date(q.to));
  }

  @StoreRoles("OWNER")
  @Get("wallet/rates")
  rates() {
    return this.billing.currentRates();
  }

  @StoreRoles("OWNER")
  @Get("wallet/topups")
  topups(@CurrentActor() actor: StoreActor) {
    return this.billing.listTopUps(actor);
  }

  @StoreRoles("OWNER")
  @Track("TOPUP_REQUEST", "CREDIT_BILLING", { idempotencyField: "idempotencyKey" })
  @Post("wallet/topups")
  createTopUp(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(topupBody)) body: z.infer<typeof topupBody>,
  ) {
    return this.billing.createTopUp(actor, body);
  }

  /** Server-side simulated QR confirmation: the request carries no amount or status. */
  @StoreRoles("OWNER")
  @Post("wallet/topups/:id/simulate-qr-payment")
  @HttpCode(200)
  simulateQr(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.billing.simulateQrPayment(actor, id);
  }

  @StoreRoles("OWNER")
  @Put("wallet/addons/slip-check")
  slipCheck(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(addonBody)) body: { enabled: boolean },
  ) {
    return this.billing.setSlipCheck(actor, body.enabled);
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Get("platform/billing/topups")
  pending() {
    return this.billing.pendingTopUps();
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Post("platform/billing/topups/:id/review")
  @HttpCode(200)
  review(
    @CurrentActor() actor: PlatformActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(reviewBody)) body: { approve: boolean },
  ) {
    return this.billing.reviewTopUp(actor, id, body.approve);
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Track("RATE_PUBLISH", "CREDIT_BILLING")
  @Post("platform/billing/rates")
  publishRate(
    @CurrentActor() actor: PlatformActor,
    @Body(new ZodBody(rateBody)) body: z.infer<typeof rateBody>,
  ) {
    return this.billing.publishRate(actor, {
      ...body,
      effectiveFrom: new Date(body.effectiveFrom),
    });
  }

  @PlatformRoles("PLATFORM_OWNER")
  @Get("platform/billing/summary")
  summary(@Query() raw: Record<string, string>) {
    const q = new ZodBody(range).transform(raw);
    return this.billing.platformSummary(new Date(q.from), new Date(q.to));
  }
}
