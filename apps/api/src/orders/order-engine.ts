/**
 * Order state machine (SRS §6, FR-05, FR-06, BR-02..07/09/11/13) as transaction-level functions.
 * Every function runs inside the caller's transaction with the store's RLS context already set.
 * Lock order everywhere: order row → its reservations → inventories (ascending id).
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { applyMovement } from "../inventory/stock.js";
import { computeQuote, type Quote, type QuoteLine } from "./quote.js";

type Tx = Prisma.TransactionClient;

export type OrderState =
  | "DRAFT"
  | "WAITING_VARIANT"
  | "RESERVED_WAITING_PAYMENT"
  | "PAID_WAITING_ADDRESS"
  | "READY_TO_SHIP"
  | "SHIPPED"
  | "COMPLETED"
  | "CANCELLED"
  | "EXPIRED";

export interface Actor {
  merchantId: string;
  /** Staff/owner member performing the action; null for customer (LINE) or system actions. */
  memberId: string | null;
}

export interface LockedOrder {
  id: string;
  state: OrderState;
  version: number;
  customer_id: string;
  recipient_name: string | null;
  phone: string | null;
  address: string | null;
  total_minor: bigint;
}

export class StaleOrderError extends ConflictException {
  constructor(message = "order summary changed; review the new summary and confirm again") {
    super(message);
  }
}

export async function lockOrder(tx: Tx, merchantId: string, orderId: string): Promise<LockedOrder> {
  const rows = await tx.$queryRaw<LockedOrder[]>`
    SELECT id, state, version, customer_id, recipient_name, phone, address, total_minor
    FROM orders WHERE merchant_id = ${merchantId}::uuid AND id = ${orderId}::uuid FOR UPDATE`;
  const order = rows[0];
  if (!order) throw new NotFoundException("order not found");
  return order;
}

async function event(
  tx: Tx,
  a: Actor,
  orderId: string,
  type: string,
  from: string | null,
  to: string,
  key?: string,
) {
  await tx.orderEvent.create({
    data: {
      merchantId: a.merchantId,
      orderId,
      actorMemberId: a.memberId,
      type,
      oldState: from,
      newState: to,
      idempotencyKey: key ?? `${type}:${randomUUID()}`,
    },
  });
}

async function loadSettings(tx: Tx, merchantId: string, lock: boolean) {
  const rows = lock
    ? await tx.$queryRaw<
        {
          shipping_fee_minor: bigint | null;
          free_shipping_min_subtotal_minor: bigint | null;
          hold_minutes: number;
        }[]
      >`
        SELECT shipping_fee_minor, free_shipping_min_subtotal_minor, hold_minutes
        FROM merchant_settings WHERE merchant_id = ${merchantId}::uuid FOR SHARE`
    : await tx.$queryRaw<
        {
          shipping_fee_minor: bigint | null;
          free_shipping_min_subtotal_minor: bigint | null;
          hold_minutes: number;
        }[]
      >`
        SELECT shipping_fee_minor, free_shipping_min_subtotal_minor, hold_minutes
        FROM merchant_settings WHERE merchant_id = ${merchantId}::uuid`;
  const s = rows[0];
  if (!s) throw new NotFoundException("store settings not found");
  return {
    shipping: {
      shippingFeeMinor: s.shipping_fee_minor,
      freeShippingMinSubtotalMinor: s.free_shipping_min_subtotal_minor,
    },
    holdMinutes: s.hold_minutes,
  };
}

async function orderLines(tx: Tx, merchantId: string, orderId: string) {
  return tx.orderItem.findMany({
    where: { merchantId, orderId },
    orderBy: { id: "asc" },
    select: { id: true, variantId: true, skuSnapshot: true, unitPriceMinor: true, qty: true },
  });
}

const toQuoteLines = (lines: Awaited<ReturnType<typeof orderLines>>): QuoteLine[] =>
  lines.map((l) => ({
    variantId: l.variantId,
    sku: l.skuSnapshot,
    unitPriceMinor: l.unitPriceMinor,
    qty: l.qty,
  }));

/** Current quote of an order (for drafts: what the customer/staff will confirm). */
export async function quoteOrder(
  tx: Tx,
  merchantId: string,
  orderId: string,
  version: number,
): Promise<Quote> {
  const [lines, settings] = [
    await orderLines(tx, merchantId, orderId),
    await loadSettings(tx, merchantId, false),
  ];
  return computeQuote(orderId, version, toQuoteLines(lines), settings.shipping);
}

export interface ItemRequest {
  variantId: string;
  qty: number;
}

/** Snapshots SKU, product name, sales unit and current price of ACTIVE variants of ACTIVE products. */
async function snapshotItems(tx: Tx, merchantId: string, items: ItemRequest[]) {
  if (items.length === 0) throw new BadRequestException("an order needs at least one item");
  const ids = [...new Set(items.map((i) => i.variantId))];
  if (ids.length !== items.length)
    throw new BadRequestException("each SKU may appear once; adjust the quantity instead");
  const variants = await tx.productVariant.findMany({
    where: { merchantId, id: { in: ids }, status: "ACTIVE", product: { status: "ACTIVE" } },
    select: {
      id: true,
      sku: true,
      label: true,
      priceMinor: true,
      product: { select: { name: true, salesUnit: true } },
    },
  });
  if (variants.length !== ids.length) throw new BadRequestException("unknown or inactive SKU");
  const byId = new Map(variants.map((v) => [v.id, v]));
  return items.map((i) => {
    const v = byId.get(i.variantId)!;
    return {
      variantId: v.id,
      skuSnapshot: v.sku,
      nameSnapshot: v.label ? `${v.product.name} (${v.label})` : v.product.name,
      salesUnitSnapshot: v.product.salesUnit,
      unitPriceMinor: v.priceMinor,
      qty: i.qty,
    };
  });
}

async function refreshTotals(tx: Tx, merchantId: string, orderId: string, version: number) {
  const q = await quoteOrder(tx, merchantId, orderId, version);
  await tx.order.update({
    where: { id: orderId },
    data: { totalMinor: q.totalMinor, shippingMinor: q.shippingMinor },
  });
  return q;
}

function newOrderNumber(): string {
  const d = new Date();
  const ymd =
    `${d.getUTCFullYear() % 100}`.padStart(2, "0") +
    `${d.getUTCMonth() + 1}`.padStart(2, "0") +
    `${d.getUTCDate()}`.padStart(2, "0");
  return `ORD-${ymd}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

/** FR-05.01: draft from staff or AI proposal; no stock is reserved. */
export async function createDraft(
  tx: Tx,
  a: Actor,
  input: { customerId: string; items: ItemRequest[]; conversationId?: string | null },
): Promise<string> {
  // FOR SHARE: serializes with customer archiving (which takes FOR UPDATE).
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM customers WHERE merchant_id = ${a.merchantId}::uuid AND id = ${input.customerId}::uuid
      AND archived_at IS NULL FOR SHARE`;
  const customer = locked[0]
    ? await tx.customer.findFirst({ where: { merchantId: a.merchantId, id: input.customerId } })
    : null;
  if (!customer) throw new BadRequestException("unknown customer");
  const items = await snapshotItems(tx, a.merchantId, input.items);
  const id = randomUUID();
  // 32 random bits per day: on the rare collision pick another number (checked first; unique index backstops).
  let number = newOrderNumber();
  for (
    let i = 0;
    i < 5 &&
    (await tx.order.findFirst({
      where: { merchantId: a.merchantId, number },
      select: { id: true },
    }));
    i++
  ) {
    number = newOrderNumber();
  }
  await tx.order.create({
    data: {
      id,
      merchantId: a.merchantId,
      customerId: input.customerId,
      conversationId: input.conversationId ?? null,
      createdByMemberId: a.memberId,
      number,
      recipientName: null,
      phone: customer.phone,
      address: customer.address,
    },
  });
  await tx.orderItem.createMany({
    data: items.map((i) => ({ ...i, merchantId: a.merchantId, orderId: id })),
  });
  await refreshTotals(tx, a.merchantId, id, 1);
  await event(tx, a, id, "ORDER_DRAFTED", null, "DRAFT");
  return id;
}

/** FR-05.03: replace draft lines at the current catalog prices; bumps the version (old confirmations go stale). */
export async function replaceDraftItems(
  tx: Tx,
  a: Actor,
  orderId: string,
  expectedVersion: number,
  items: ItemRequest[],
) {
  const order = await lockOrder(tx, a.merchantId, orderId);
  if (order.state !== "DRAFT" && order.state !== "WAITING_VARIANT")
    throw new ConflictException("only drafts can be edited");
  if (order.version !== expectedVersion)
    throw new StaleOrderError("the draft was changed by someone else");
  const snap = await snapshotItems(tx, a.merchantId, items);
  await tx.orderItem.deleteMany({ where: { merchantId: a.merchantId, orderId } });
  await tx.orderItem.createMany({
    data: snap.map((i) => ({ ...i, merchantId: a.merchantId, orderId })),
  });
  await tx.order.update({ where: { id: orderId }, data: { version: order.version + 1 } });
  await refreshTotals(tx, a.merchantId, orderId, order.version + 1);
  await event(tx, a, orderId, "DRAFT_UPDATED", order.state, order.state);
}

/** DRAFT ⇄ WAITING_VARIANT (missing option details; no new order is created). */
export async function setWaitingVariant(tx: Tx, a: Actor, orderId: string, waiting: boolean) {
  const order = await lockOrder(tx, a.merchantId, orderId);
  const from = waiting ? "DRAFT" : "WAITING_VARIANT";
  const to = waiting ? "WAITING_VARIANT" : "DRAFT";
  if (order.state === to) return;
  if (order.state !== from) throw new ConflictException(`order is ${order.state}`);
  await tx.order.update({ where: { id: orderId }, data: { state: to } });
  await event(tx, a, orderId, waiting ? "WAITING_VARIANT" : "VARIANT_CONFIRMED", from, to);
}

/**
 * Releases HELD reservations of a locked RESERVED_WAITING_PAYMENT order exactly once and moves it to
 * CANCELLED or EXPIRED (FR-05.04, BR-05).
 */
async function releaseOrder(tx: Tx, a: Actor, order: LockedOrder, to: "CANCELLED" | "EXPIRED") {
  const held = await tx.$queryRaw<
    { id: string; inventory_id: string; order_item_id: string; qty: number }[]
  >`
    SELECT r.id, r.inventory_id, r.order_item_id, r.qty
    FROM stock_reservations r JOIN order_items oi ON oi.merchant_id = r.merchant_id AND oi.id = r.order_item_id
    WHERE r.merchant_id = ${a.merchantId}::uuid AND oi.order_id = ${order.id}::uuid AND r.state = 'HELD'
    ORDER BY r.inventory_id FOR UPDATE OF r`;
  await tx.$queryRaw`
    SELECT id FROM inventories WHERE merchant_id = ${a.merchantId}::uuid
      AND id = ANY(${held.map((h) => h.inventory_id)}::uuid[]) ORDER BY id FOR UPDATE`;
  for (const r of held) {
    await applyMovement(tx, {
      merchantId: a.merchantId,
      inventoryId: r.inventory_id,
      kind: "RELEASE",
      unsoldDelta: 0,
      reservedDelta: -r.qty,
      effectKey: `release:${r.id}`,
      orderItemId: r.order_item_id,
      actorMemberId: a.memberId,
    });
    await tx.$executeRaw`
      UPDATE stock_reservations SET state = ${to === "EXPIRED" ? "EXPIRED" : "RELEASED"}, resolved_at = now()
      WHERE merchant_id = ${a.merchantId}::uuid AND id = ${r.id}::uuid AND state = 'HELD'`;
  }
  await tx.order.update({ where: { id: order.id }, data: { state: to } });
  await event(
    tx,
    a,
    order.id,
    to === "EXPIRED" ? "RESERVATION_EXPIRED" : "ORDER_CANCELLED",
    order.state,
    to,
  );
}

/**
 * Releases at most ONE expired hold (database time) per call, so each call locks a single order's inventories
 * in ascending order — the same pattern as confirmation — and cannot deadlock with it (FR-05.04).
 * Callers run it in its own short transaction, repeatedly, before reservation/payment and on admin refresh.
 * Returns false when nothing (unlocked) is due.
 */
export async function reconcileOneExpired(tx: Tx, merchantId: string): Promise<boolean> {
  const due = await tx.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM orders o
    WHERE o.merchant_id = ${merchantId}::uuid AND o.state = 'RESERVED_WAITING_PAYMENT'
      AND EXISTS (SELECT 1 FROM stock_reservations r JOIN order_items oi
                    ON oi.merchant_id = r.merchant_id AND oi.id = r.order_item_id
                  WHERE r.merchant_id = o.merchant_id AND oi.order_id = o.id
                    AND r.state = 'HELD' AND r.expires_at <= now())
    ORDER BY o.id LIMIT 1
    FOR UPDATE OF o SKIP LOCKED`;
  const id = due[0]?.id;
  if (!id) return false;
  const order = await lockOrder(tx, merchantId, id);
  if (order.state === "RESERVED_WAITING_PAYMENT")
    await releaseOrder(tx, { merchantId, memberId: null }, order, "EXPIRED");
  return true;
}

export interface ConfirmInput {
  orderId: string;
  version: number;
  summaryHash: string;
  idempotencyKey: string;
  /** Exactly one: verified customer event (LINE) or authorized staff member. */
  webhookEventId?: string | null;
}

/**
 * FR-05.02, BR-04, BR-09, BR-11: confirms the latest summary and reserves all lines atomically or nothing.
 * Retrying with the same idempotency key returns the same result without reserving again.
 */
export async function confirmOrder(
  tx: Tx,
  a: Actor,
  input: ConfirmInput,
): Promise<{ replayed: boolean }> {
  const previous = await tx.orderConfirmation.findUnique({
    where: {
      merchantId_idempotencyKey: { merchantId: a.merchantId, idempotencyKey: input.idempotencyKey },
    },
    select: { orderId: true, orderVersion: true, summaryHash: true },
  });
  if (previous) {
    if (
      previous.orderId !== input.orderId ||
      previous.orderVersion !== input.version ||
      Buffer.from(previous.summaryHash).toString("hex") !== input.summaryHash
    ) {
      throw new ConflictException("idempotency key reused with a different request");
    }
    return { replayed: true };
  }
  if (Boolean(input.webhookEventId) === Boolean(a.memberId)) {
    throw new BadRequestException(
      "confirmation needs exactly one of customer event or staff actor",
    );
  }

  const order = await lockOrder(tx, a.merchantId, input.orderId);
  if (order.state !== "DRAFT") throw new ConflictException(`order is ${order.state}`);
  if (order.version !== input.version) throw new StaleOrderError();

  const settings = await loadSettings(tx, a.merchantId, true);
  const lines = await orderLines(tx, a.merchantId, order.id);
  // Stale if any price, SKU or availability changed since the summary (BR-09).
  const current = await tx.productVariant.findMany({
    where: {
      merchantId: a.merchantId,
      id: { in: lines.map((l) => l.variantId) },
      status: "ACTIVE",
      product: { status: "ACTIVE" },
    },
    select: { id: true, sku: true, priceMinor: true },
  });
  const byId = new Map(current.map((v) => [v.id, v]));
  for (const l of lines) {
    const v = byId.get(l.variantId);
    if (!v || v.priceMinor !== l.unitPriceMinor || v.sku !== l.skuSnapshot)
      throw new StaleOrderError();
  }
  const quote = computeQuote(order.id, order.version, toQuoteLines(lines), settings.shipping);
  if (quote.shippingMinor === null) {
    throw new UnprocessableEntityException(
      "the store has not configured shipping; it must be set before confirmation",
    );
  }
  if (quote.summaryHash !== input.summaryHash) throw new StaleOrderError();

  // Reserve every line or none (a failure throws and rolls the whole transaction back).
  const inventories = await tx.$queryRaw<{ id: string; variant_id: string }[]>`
    SELECT id, variant_id FROM inventories WHERE merchant_id = ${a.merchantId}::uuid
      AND variant_id = ANY(${lines.map((l) => l.variantId)}::uuid[]) ORDER BY id FOR UPDATE`;
  const inventoryOf = new Map(inventories.map((i) => [i.variant_id, i.id]));

  const confirmationId = randomUUID();
  await tx.orderConfirmation.create({
    data: {
      id: confirmationId,
      merchantId: a.merchantId,
      orderId: order.id,
      webhookEventId: input.webhookEventId ?? null,
      actorMemberId: a.memberId,
      orderVersion: order.version,
      summaryHash: new Uint8Array(Buffer.from(quote.summaryHash, "hex")),
      idempotencyKey: input.idempotencyKey,
    },
  });
  for (const l of [...lines].sort((x, y) =>
    inventoryOf.get(x.variantId)! < inventoryOf.get(y.variantId)! ? -1 : 1,
  )) {
    const inventoryId = inventoryOf.get(l.variantId);
    if (!inventoryId) throw new ConflictException("missing inventory");
    await applyMovement(tx, {
      merchantId: a.merchantId,
      inventoryId,
      kind: "RESERVE",
      unsoldDelta: 0,
      reservedDelta: l.qty,
      effectKey: `reserve:${confirmationId}:${l.id}`,
      orderItemId: l.id,
      actorMemberId: a.memberId,
    });
    await tx.$executeRaw`
      INSERT INTO stock_reservations (merchant_id, order_item_id, inventory_id, confirmation_id, qty, state, expires_at)
      VALUES (${a.merchantId}::uuid, ${l.id}::uuid, ${inventoryId}::uuid, ${confirmationId}::uuid, ${l.qty}, 'HELD',
              now() + make_interval(mins => ${settings.holdMinutes}::int))`;
  }
  await tx.order.update({
    where: { id: order.id },
    data: {
      state: "RESERVED_WAITING_PAYMENT",
      shippingMinor: quote.shippingMinor,
      totalMinor: quote.totalMinor,
    },
  });
  await event(
    tx,
    a,
    order.id,
    "ORDER_CONFIRMED",
    "DRAFT",
    "RESERVED_WAITING_PAYMENT",
    `confirm:${input.idempotencyKey}`,
  );
  return { replayed: false };
}

/** FR-05.03/04: cancel a draft, or a reserved order with exactly-once release. Paid orders need a support case. */
export async function cancelOrder(tx: Tx, a: Actor, orderId: string): Promise<void> {
  const order = await lockOrder(tx, a.merchantId, orderId);
  if (order.state === "CANCELLED") return;
  if (order.state === "DRAFT" || order.state === "WAITING_VARIANT") {
    await tx.order.update({ where: { id: orderId }, data: { state: "CANCELLED" } });
    await event(tx, a, orderId, "ORDER_CANCELLED", order.state, "CANCELLED");
    return;
  }
  if (order.state === "RESERVED_WAITING_PAYMENT") {
    await releaseOrder(tx, a, order, "CANCELLED");
    return;
  }
  throw new ConflictException(
    `order is ${order.state}; paid orders are handled through a support case`,
  );
}

export interface AddressInput {
  recipientName: string;
  phone: string;
  address: string;
}

export const addressComplete = (o: {
  recipient_name: string | null;
  phone: string | null;
  address: string | null;
}) => Boolean(o.recipient_name?.trim() && o.phone?.trim() && o.address?.trim());

/** FR-06.01 / FR-05.06: record a validated address; a paid order waiting for it becomes READY_TO_SHIP. */
export async function setAddress(
  tx: Tx,
  a: Actor,
  orderId: string,
  input: AddressInput,
): Promise<void> {
  const order = await lockOrder(tx, a.merchantId, orderId);
  const editable: OrderState[] = [
    "DRAFT",
    "WAITING_VARIANT",
    "RESERVED_WAITING_PAYMENT",
    "PAID_WAITING_ADDRESS",
  ];
  if (!editable.includes(order.state))
    throw new ConflictException(`address cannot change when order is ${order.state}`);
  await tx.order.update({
    where: { id: orderId },
    data: { recipientName: input.recipientName, phone: input.phone, address: input.address },
  });
  if (order.state === "PAID_WAITING_ADDRESS") {
    await tx.order.update({ where: { id: orderId }, data: { state: "READY_TO_SHIP" } });
    await event(tx, a, orderId, "ADDRESS_VALIDATED", "PAID_WAITING_ADDRESS", "READY_TO_SHIP");
  }
}

/** FR-05.07 / BR-07: READY_TO_SHIP → SHIPPED only with carrier and tracking. */
export async function markShipped(
  tx: Tx,
  a: Actor,
  orderId: string,
  carrier: string,
  trackingCode: string,
) {
  const order = await lockOrder(tx, a.merchantId, orderId);
  const existing = await tx.shippingRecord.findFirst({
    where: { merchantId: a.merchantId, orderId },
  });
  if (
    order.state === "SHIPPED" &&
    existing?.carrier === carrier &&
    existing.trackingCode === trackingCode
  )
    return;
  if (order.state !== "READY_TO_SHIP") throw new ConflictException(`order is ${order.state}`);
  const data = {
    carrier,
    trackingCode,
    status: "SHIPPED",
    shippedAt: new Date(),
    updatedByMemberId: a.memberId,
  };
  if (existing) await tx.shippingRecord.update({ where: { id: existing.id }, data });
  else await tx.shippingRecord.create({ data: { ...data, merchantId: a.merchantId, orderId } });
  await tx.order.update({ where: { id: orderId }, data: { state: "SHIPPED" } });
  await event(tx, a, orderId, "ORDER_SHIPPED", "READY_TO_SHIP", "SHIPPED");
}

export async function markCompleted(tx: Tx, a: Actor, orderId: string) {
  const order = await lockOrder(tx, a.merchantId, orderId);
  if (order.state === "COMPLETED") return;
  if (order.state !== "SHIPPED") throw new ConflictException(`order is ${order.state}`);
  await tx.shippingRecord.updateMany({
    where: { merchantId: a.merchantId, orderId },
    data: { status: "COMPLETED", completedAt: new Date(), updatedByMemberId: a.memberId },
  });
  await tx.order.update({ where: { id: orderId }, data: { state: "COMPLETED" } });
  await event(tx, a, orderId, "ORDER_COMPLETED", "SHIPPED", "COMPLETED");
}

/** Opens (or reuses the active) support case for a payment/order exception (FR-06.03/05, BR-14). */
export async function openOrderCase(
  tx: Tx,
  a: Actor,
  order: LockedOrder,
  category: string,
  reason: string,
) {
  await tx.supportCase.createMany({
    data: {
      merchantId: a.merchantId,
      customerId: order.customer_id,
      orderId: order.id,
      assignedMemberId: null,
      category,
      dedupKey: `${category}:${order.id}`,
      reason,
      status: "OPEN",
    },
    skipDuplicates: true,
  });
}

export const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
