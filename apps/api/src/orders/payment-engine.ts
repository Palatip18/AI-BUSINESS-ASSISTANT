/**
 * Payment recording and Store Owner verification (FR-06.01..05, BR-06, Data Dictionary atomic boundary 3).
 * Lock order: payment → order → reservations → inventories (ascending id).
 */
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import { applyMovement } from "../inventory/stock.js";
import { type Actor, addressComplete, lockOrder, openOrderCase } from "./order-engine.js";

type Tx = Prisma.TransactionClient;

/**
 * Records customer evidence as a payment awaiting Owner verification. Never revenue by itself (FR-06.02).
 * Evidence for an order that is not awaiting payment (late, duplicate or after payment) is still recorded and
 * escalated to a support case (FR-06.05, BR-14), never refused or applied automatically.
 */
export async function recordPendingPayment(
  tx: Tx,
  a: Actor,
  orderId: string,
  evidenceId: string | null,
): Promise<string> {
  const order = await lockOrder(tx, a.merchantId, orderId);
  if (order.state === "DRAFT" || order.state === "WAITING_VARIANT") {
    throw new ConflictException("the order is not confirmed yet");
  }
  const payment = await tx.payment.create({
    data: { merchantId: a.merchantId, orderId, evidenceId, status: "PENDING_VERIFICATION" },
    select: { id: true },
  });
  if (order.state !== "RESERVED_WAITING_PAYMENT") {
    await openOrderCase(
      tx,
      a,
      order,
      "PAYMENT_ISSUE",
      `payment evidence received while order is ${order.state}`,
    );
  }
  return payment.id;
}

/** Bank references compare case- and whitespace-insensitively (duplicate detection). */
export const normalizeReference = (r: string) => r.toUpperCase().replace(/\s+/g, "");

export interface VerifyInput {
  paymentId: string;
  decision: "CONFIRM" | "REJECT";
  /** Amount the Owner verified in the bank record (satang). Required to confirm. */
  amountMinor: bigint | null;
  /** Unique bank/transfer reference from the bank record. Required to confirm. */
  reference: string | null;
  reason: string | null;
  idempotencyKey: string;
}

export type VerifyOutcome =
  | { status: "CONFIRMED"; orderState: "PAID_WAITING_ADDRESS" | "READY_TO_SHIP" }
  | { status: "REJECTED"; reason: string };

/**
 * Owner verification of an actual transfer. Confirms only an exact full amount with a reference not used by
 * another confirmed payment, for an order that still holds its reservations. Everything else is recorded as
 * REJECTED and escalated to a support case (no automatic refund). Idempotent by key.
 */
export async function verifyPayment(tx: Tx, a: Actor, input: VerifyInput): Promise<VerifyOutcome> {
  const previous = await tx.paymentVerification.findUnique({
    where: {
      merchantId_idempotencyKey: { merchantId: a.merchantId, idempotencyKey: input.idempotencyKey },
    },
    select: {
      paymentId: true,
      outcome: true,
      uncertainty: true,
      visibleAmountMinor: true,
      visibleReference: true,
      payment: { select: { order: { select: { state: true } } } },
    },
  });
  if (previous) {
    const same =
      previous.paymentId === input.paymentId &&
      previous.visibleAmountMinor === input.amountMinor &&
      previous.visibleReference ===
        (input.reference === null ? null : normalizeReference(input.reference)) &&
      (input.decision === "CONFIRM" || previous.outcome === "REJECTED");
    if (!same) throw new ConflictException("idempotency key reused with a different request");
    return previous.outcome === "CONFIRMED"
      ? {
          status: "CONFIRMED",
          orderState: previous.payment.order.state as "PAID_WAITING_ADDRESS" | "READY_TO_SHIP",
        }
      : { status: "REJECTED", reason: previous.uncertainty ?? "rejected" };
  }

  const payments = await tx.$queryRaw<{ id: string; order_id: string; status: string }[]>`
    SELECT id, order_id, status FROM payments
    WHERE merchant_id = ${a.merchantId}::uuid AND id = ${input.paymentId}::uuid FOR UPDATE`;
  const payment = payments[0];
  if (!payment) throw new NotFoundException("payment not found");
  if (payment.status !== "PENDING_VERIFICATION")
    throw new ConflictException(`payment is ${payment.status}`);

  const order = await lockOrder(tx, a.merchantId, payment.order_id);
  const reference = input.reference === null ? null : normalizeReference(input.reference);

  const reject = async (reason: string, escalate: boolean): Promise<VerifyOutcome> => {
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "REJECTED",
        amountMinor: input.amountMinor,
        reference,
        reviewerMemberId: a.memberId,
        reviewReason: reason,
      },
    });
    await tx.paymentVerification.create({
      data: {
        merchantId: a.merchantId,
        paymentId: payment.id,
        source: "OWNER_REVIEW",
        outcome: "REJECTED",
        visibleAmountMinor: input.amountMinor,
        visibleReference: reference,
        uncertainty: reason,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (escalate) await openOrderCase(tx, a, order, "PAYMENT_ISSUE", reason);
    return { status: "REJECTED", reason };
  };

  if (input.decision === "REJECT") return reject(input.reason ?? "rejected by owner", true);
  if (order.state !== "RESERVED_WAITING_PAYMENT") {
    // FR-05.04 / FR-06.05: late payment for an expired or cancelled order is not accepted automatically.
    return reject(`order is ${order.state}; payment needs manual handling`, true);
  }
  if (input.amountMinor === null || reference === null) {
    throw new ConflictException("amount and bank reference are required to confirm");
  }
  if (input.amountMinor !== order.total_minor) {
    return reject(
      `amount ${input.amountMinor} does not equal the amount due ${order.total_minor}`,
      true,
    );
  }
  const duplicate = await tx.payment.findFirst({
    where: { merchantId: a.merchantId, status: "CONFIRMED", reference },
    select: { id: true },
  });
  if (duplicate) return reject("reference already used by another confirmed payment", true);

  const held = await tx.$queryRaw<
    { id: string; inventory_id: string; order_item_id: string; qty: number }[]
  >`
    SELECT r.id, r.inventory_id, r.order_item_id, r.qty
    FROM stock_reservations r JOIN order_items oi ON oi.merchant_id = r.merchant_id AND oi.id = r.order_item_id
    WHERE r.merchant_id = ${a.merchantId}::uuid AND oi.order_id = ${order.id}::uuid
      AND r.state = 'HELD' AND r.expires_at > now()
    ORDER BY r.inventory_id FOR UPDATE OF r`;
  const lineCount = await tx.orderItem.count({
    where: { merchantId: a.merchantId, orderId: order.id },
  });
  if (held.length !== lineCount) return reject("reservation is no longer held", true);
  await tx.$queryRaw`
    SELECT id FROM inventories WHERE merchant_id = ${a.merchantId}::uuid
      AND id = ANY(${held.map((h) => h.inventory_id)}::uuid[]) ORDER BY id FOR UPDATE`;

  // FR-06.04: finalize the reservation into a sale exactly once.
  for (const r of held) {
    await applyMovement(tx, {
      merchantId: a.merchantId,
      inventoryId: r.inventory_id,
      kind: "SALE",
      unsoldDelta: -r.qty,
      reservedDelta: -r.qty,
      effectKey: `sale:${r.id}`,
      orderItemId: r.order_item_id,
      actorMemberId: a.memberId,
    });
    await tx.$executeRaw`
      UPDATE stock_reservations SET state = 'SOLD', resolved_at = now()
      WHERE merchant_id = ${a.merchantId}::uuid AND id = ${r.id}::uuid AND state = 'HELD'`;
  }
  const next = addressComplete(order) ? "READY_TO_SHIP" : "PAID_WAITING_ADDRESS";
  await tx.payment.update({
    where: { id: payment.id },
    data: {
      status: "CONFIRMED",
      amountMinor: input.amountMinor,
      reference,
      reviewerMemberId: a.memberId,
      confirmedAt: new Date(),
      reviewReason: input.reason,
    },
  });
  await tx.paymentVerification.create({
    data: {
      merchantId: a.merchantId,
      paymentId: payment.id,
      source: "OWNER_REVIEW",
      outcome: "CONFIRMED",
      visibleAmountMinor: input.amountMinor,
      visibleReference: reference,
      idempotencyKey: input.idempotencyKey,
    },
  });
  await tx.order.update({ where: { id: order.id }, data: { state: next } });
  await tx.orderEvent.create({
    data: {
      merchantId: a.merchantId,
      orderId: order.id,
      actorMemberId: a.memberId,
      type: "PAYMENT_CONFIRMED",
      oldState: "RESERVED_WAITING_PAYMENT",
      newState: next,
      idempotencyKey: `payment:${payment.id}`,
    },
  });
  return { status: "CONFIRMED", orderState: next };
}
