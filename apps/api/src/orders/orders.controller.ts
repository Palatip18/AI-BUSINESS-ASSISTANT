import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { z } from "zod";
import { CurrentActor, type StoreActor, StoreRoles } from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { MAX_EVIDENCE_BYTES } from "../storage/object-storage.js";
import { OrdersService } from "./orders.service.js";
import { Track } from "../metrics/track.js";

const key = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);
const items = z
  .array(z.object({ variantId: z.uuid(), qty: z.number().int().min(1).max(10_000) }).strict())
  .min(1)
  .max(50);
const ORDER_STATES = [
  "DRAFT",
  "WAITING_VARIANT",
  "RESERVED_WAITING_PAYMENT",
  "PAID_WAITING_ADDRESS",
  "READY_TO_SHIP",
  "SHIPPED",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
] as const;

const createBody = z.object({ customerId: z.uuid(), items }).strict();
const itemsBody = z.object({ version: z.number().int().min(1), items }).strict();
const confirmBody = z
  .object({
    version: z.number().int().min(1),
    summaryHash: z.string().regex(/^[0-9a-f]{64}$/),
    idempotencyKey: key,
  })
  .strict();
const addressBody = z
  .object({
    recipientName: z.string().trim().min(1).max(100),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9][0-9 -]{7,18}[0-9]$/, "invalid phone number"),
    address: z.string().trim().min(10).max(500),
  })
  .strict();
const shipBody = z
  .object({
    carrier: z.string().trim().min(1).max(80),
    trackingCode: z.string().trim().min(3).max(80),
  })
  .strict();
const verifyBody = z
  .object({
    decision: z.enum(["CONFIRM", "REJECT"]),
    amountMinor: z.number().int().min(0).max(100_000_000_00).nullable().default(null),
    reference: z.string().trim().min(3).max(100).nullable().default(null),
    reason: z.string().trim().max(500).nullable().default(null),
    idempotencyKey: key,
  })
  .strict()
  .refine((v) => v.decision === "REJECT" || (v.amountMinor !== null && v.reference !== null), {
    message: "amount and bank reference are required to confirm",
  });
const customerBody = z
  .object({
    displayName: z.string().trim().min(1).max(100),
    phone: z.string().trim().max(30).nullable().default(null),
    address: z.string().trim().max(500).nullable().default(null),
  })
  .strict();
const listQuery = z.object({
  state: z.enum(ORDER_STATES).optional(),
  customerId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const customerQuery = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Orders, shipping and customers: Owner and Staff. Payment verification and evidence: Owner only. */
@ApiTags("orders")
@StoreRoles("OWNER", "STAFF")
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get("orders")
  list(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    const q = new ZodBody(listQuery).transform(raw);
    return this.orders.list(actor, {
      page: q.page,
      pageSize: q.pageSize,
      ...(q.state ? { state: q.state } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
    });
  }

  @Post("orders/reconcile-expired")
  @HttpCode(200)
  async reconcile(@CurrentActor() actor: StoreActor) {
    return { released: await this.orders.reconcile(actor) };
  }

  @Get("orders/:id")
  get(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.orders.get(actor, id);
  }

  @Track("ORDER_DRAFT_CREATE")
  @Post("orders")
  async create(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(createBody)) body: z.infer<typeof createBody>,
  ) {
    return this.orders.get(actor, await this.orders.createDraft(actor, body));
  }

  @Put("orders/:id/items")
  async replaceItems(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(itemsBody)) body: z.infer<typeof itemsBody>,
  ) {
    await this.orders.replaceItems(actor, id, body.version, body.items);
    return this.orders.get(actor, id);
  }

  @Post("orders/:id/waiting-variant")
  @HttpCode(200)
  async waiting(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    await this.orders.setWaitingVariant(actor, id, true);
    return this.orders.get(actor, id);
  }

  @Post("orders/:id/resume-draft")
  @HttpCode(200)
  async resume(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    await this.orders.setWaitingVariant(actor, id, false);
    return this.orders.get(actor, id);
  }

  @Track("ORDER_CONFIRM", "BACKEND", { idempotencyField: "idempotencyKey" })
  @Post("orders/:id/confirm")
  @HttpCode(200)
  async confirm(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(confirmBody)) body: z.infer<typeof confirmBody>,
  ) {
    await this.orders.confirm(actor, { orderId: id, ...body });
    return this.orders.get(actor, id);
  }

  @Track("ORDER_CANCEL")
  @Post("orders/:id/cancel")
  @HttpCode(200)
  async cancel(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    await this.orders.cancel(actor, id);
    return this.orders.get(actor, id);
  }

  @Put("orders/:id/address")
  async address(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(addressBody)) body: z.infer<typeof addressBody>,
  ) {
    await this.orders.setAddress(actor, id, body);
    return this.orders.get(actor, id);
  }

  @Track("ORDER_SHIP")
  @Post("orders/:id/ship")
  @HttpCode(200)
  async ship(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(shipBody)) body: z.infer<typeof shipBody>,
  ) {
    await this.orders.ship(actor, id, body.carrier, body.trackingCode);
    return this.orders.get(actor, id);
  }

  @Post("orders/:id/complete")
  @HttpCode(200)
  async complete(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    await this.orders.complete(actor, id);
    return this.orders.get(actor, id);
  }

  @Track("PAYMENT_EVIDENCE_UPLOAD")
  @Post("orders/:id/evidence")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_EVIDENCE_BYTES, files: 1 } }), // in memory; never written by multer
  )
  uploadEvidence(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    return this.orders.uploadEvidence(actor, id, file?.buffer ?? Buffer.alloc(0));
  }

  @StoreRoles("OWNER")
  @Get("evidence/:id")
  async evidence(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { bytes, contentType } = await this.orders.evidence(actor, id);
    res
      .status(200)
      .set({
        "Content-Type": contentType,
        "Content-Disposition": "attachment",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      })
      .send(bytes);
  }

  @StoreRoles("OWNER")
  @Track("PAYMENT_VERIFY", "BACKEND", { idempotencyField: "idempotencyKey" })
  @Post("payments/:id/verify")
  @HttpCode(200)
  verify(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(verifyBody)) body: z.infer<typeof verifyBody>,
  ) {
    return this.orders.verifyPayment(actor, {
      paymentId: id,
      decision: body.decision,
      amountMinor: body.amountMinor === null ? null : BigInt(body.amountMinor),
      reference: body.reference,
      reason: body.reason,
      idempotencyKey: body.idempotencyKey,
    });
  }

  @Post("customers")
  createCustomer(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(customerBody)) body: z.infer<typeof customerBody>,
  ) {
    return this.orders.createCustomer(actor, body);
  }

  @Patch("customers/:id")
  updateCustomer(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(customerBody)) body: z.infer<typeof customerBody>,
  ) {
    return this.orders.updateCustomer(actor, id, body);
  }

  @StoreRoles("OWNER")
  @Post("customers/:id/archive")
  @HttpCode(200)
  archiveCustomer(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.orders.archiveCustomer(actor, id);
  }

  @Get("customers")
  customers(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    const q = new ZodBody(customerQuery).transform(raw);
    return this.orders.listCustomers(actor, q.search, q.page, q.pageSize);
  }
}
