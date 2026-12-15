/**
 * Prepaid credit wallet, simulated top-ups and usage metering (FR-09, BR-20, SEC-08; Data Dictionary atomic
 * boundary 4). Transaction-level functions; the caller sets the store's RLS context.
 * Lock order: wallet → top-up / hold → usage → ledger. Never hold a transaction open across a provider call:
 * reserve() commits a hold, the caller calls the provider, then settle()/release() run in a new transaction.
 */
import { ConflictException, HttpException, HttpStatus, NotFoundException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { chargeFor } from "./charge.js";

export { chargeFor };

type Tx = Prisma.TransactionClient;

export type RateCategory =
  "LLM_INPUT_TOKENS" | "LLM_OUTPUT_TOKENS" | "EMBEDDING_TOKENS" | "IMAGE_PROCESSING" | "SLIP_CHECK";

export class InsufficientCreditsError extends HttpException {
  constructor() {
    super("insufficient credits", HttpStatus.PAYMENT_REQUIRED);
  }
}

interface LockedWallet {
  id: string;
  balance_minor: bigint;
  held_minor: bigint;
}

export async function lockWallet(tx: Tx, merchantId: string): Promise<LockedWallet> {
  const rows = await tx.$queryRaw<LockedWallet[]>`
    SELECT id, balance_minor, held_minor FROM credit_wallets WHERE merchant_id = ${merchantId}::uuid FOR UPDATE`;
  const w = rows[0];
  if (!w) throw new NotFoundException("wallet not found");
  return w;
}

async function ledger(
  tx: Tx,
  e: {
    merchantId: string;
    walletId: string;
    kind: "TOPUP" | "HOLD" | "HOLD_RELEASE" | "CHARGE" | "CORRECTION";
    balanceDelta: bigint;
    heldDelta: bigint;
    effectKey: string;
    topupId?: string;
    holdId?: string;
    usageId?: string;
    actorUserId?: string | null;
  },
) {
  await tx.creditLedger.create({
    data: {
      merchantId: e.merchantId,
      walletId: e.walletId,
      kind: e.kind,
      balanceDelta: e.balanceDelta,
      heldDelta: e.heldDelta,
      effectKey: e.effectKey,
      topupId: e.topupId ?? null,
      holdId: e.holdId ?? null,
      usageId: e.usageId ?? null,
      actorUserId: e.actorUserId ?? null,
    },
  });
  await tx.$executeRaw`
    UPDATE credit_wallets SET balance_minor = balance_minor + ${e.balanceDelta}::bigint,
      held_minor = held_minor + ${e.heldDelta}::bigint, updated_at = now()
    WHERE id = ${e.walletId}::uuid`;
}

// ---------------- simulated top-ups (FR-09.01) ----------------

/**
 * Shared settlement of both simulated paths: credits a PENDING top-up exactly once. The amount always comes
 * from the stored top-up, never from the client.
 */
export async function settleTopUp(
  tx: Tx,
  merchantId: string,
  topupId: string,
  outcome: {
    confirmed: boolean;
    externalRef: string | null;
    reviewedByRoleId: string | null;
    actorUserId: string | null;
  },
): Promise<"CONFIRMED" | "REJECTED" | "ALREADY_SETTLED"> {
  const wallet = await lockWallet(tx, merchantId);
  const rows = await tx.$queryRaw<{ id: string; state: string; amount_minor: bigint }[]>`
    SELECT id, state, amount_minor FROM credit_top_ups
    WHERE merchant_id = ${merchantId}::uuid AND id = ${topupId}::uuid FOR UPDATE`;
  const topup = rows[0];
  if (!topup) throw new NotFoundException("top-up not found");
  if (topup.state !== "PENDING") return "ALREADY_SETTLED";
  await tx.creditTopUp.update({
    where: { id: topupId },
    data: {
      state: outcome.confirmed ? "CONFIRMED" : "REJECTED",
      externalRef: outcome.externalRef,
      reviewedByRoleId: outcome.reviewedByRoleId,
      reviewedAt: new Date(),
    },
  });
  if (!outcome.confirmed) return "REJECTED";
  await ledger(tx, {
    merchantId,
    walletId: wallet.id,
    kind: "TOPUP",
    balanceDelta: topup.amount_minor,
    heldDelta: 0n,
    effectKey: `topup:${topupId}`,
    topupId,
    actorUserId: outcome.actorUserId,
  });
  return "CONFIRMED";
}

// ---------------- metering (FR-09.03/04) ----------------

export interface MeterLine {
  category: RateCategory;
  /** Upper bound of billable units for this call (e.g. max input/output tokens). */
  maxUnits: bigint;
}

/** Rate in effect now (database time) for a provider/model/category. */
async function currentRate(tx: Tx, provider: string, model: string, category: RateCategory) {
  const rows = await tx.$queryRaw<{ id: string; price_minor: bigint; units_per_price: bigint }[]>`
    SELECT id, price_minor, units_per_price FROM service_rates
    WHERE provider = ${provider} AND model = ${model} AND category = ${category}
      AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
    ORDER BY version DESC LIMIT 1`;
  return rows[0] ?? null;
}

export interface Reservation {
  holdId: string;
  usageId: string;
  maximumMinor: bigint;
  /** True when this call key was already reserved (retry). */
  existing: boolean;
}

/**
 * Reserves the worst-case charge before a billable call. Captures the rate version per category so the call
 * is settled at the rate shown before use, not today's rate. Insufficient available credit → no call.
 */
export async function reserve(
  tx: Tx,
  merchantId: string,
  input: {
    callKey: string;
    provider: string;
    model: string;
    lines: MeterLine[];
    runId?: string | null;
    holdMinutes?: number;
  },
): Promise<Reservation> {
  let wallet = await lockWallet(tx, merchantId);
  if (await releaseExpiredHolds(tx, merchantId, wallet.id)) {
    // Expiry changed held_minor; the previously selected row is only a snapshot.
    wallet = await lockWallet(tx, merchantId);
  }
  const prior = await tx.creditHold.findUnique({
    where: { merchantId_callKey: { merchantId, callKey: input.callKey } },
    select: {
      id: true,
      state: true,
      maximumMinor: true,
      usageRecordAsHold: {
        select: {
          id: true,
          provider: true,
          model: true,
          usageChargeLineAsUsages: { select: { category: true, reservedUnits: true } },
        },
      },
    },
  });
  if (prior) {
    // A call key is reusable only as a retry of the same still-held reservation; never after it finished.
    const u = prior.usageRecordAsHold;
    const sameLines =
      u !== null &&
      u.usageChargeLineAsUsages.length === input.lines.length &&
      input.lines.every((l) =>
        u.usageChargeLineAsUsages.some(
          (c) => c.category === l.category && c.reservedUnits === l.maxUnits,
        ),
      );
    if (
      prior.state !== "HELD" ||
      !u ||
      u.provider !== input.provider ||
      u.model !== input.model ||
      !sameLines
    ) {
      throw new ConflictException("call key already used");
    }
    return { holdId: prior.id, usageId: u.id, maximumMinor: prior.maximumMinor, existing: true };
  }

  const priced = [];
  for (const line of input.lines) {
    const rate = await currentRate(tx, input.provider, input.model, line.category);
    if (!rate)
      throw new ConflictException(
        `no published rate for ${input.provider}/${input.model}/${line.category}`,
      );
    priced.push({
      ...line,
      rate,
      max: chargeFor(line.maxUnits, rate.price_minor, rate.units_per_price),
    });
  }
  const maximumMinor = priced.reduce((s, l) => s + l.max, 0n);
  if (wallet.balance_minor - wallet.held_minor < maximumMinor) throw new InsufficientCreditsError();

  const hold = await tx.creditHold.create({
    data: {
      merchantId,
      walletId: wallet.id,
      callKey: input.callKey,
      maximumMinor,
      state: "HELD",
      expiresAt: new Date(Date.now() + (input.holdMinutes ?? 15) * 60_000),
    },
    select: { id: true },
  });
  const usage = await tx.usageRecord.create({
    data: {
      merchantId,
      holdId: hold.id,
      runId: input.runId ?? null,
      provider: input.provider,
      model: input.model,
      status: "PENDING",
    },
    select: { id: true },
  });
  await tx.usageChargeLine.createMany({
    data: priced.map((l) => ({
      merchantId,
      usageId: usage.id,
      rateId: l.rate.id,
      category: l.category,
      reservedUnits: l.maxUnits,
      unitPriceMinor: l.rate.price_minor,
      unitsPerPrice: l.rate.units_per_price,
    })),
  });
  if (maximumMinor > 0n) {
    await ledger(tx, {
      merchantId,
      walletId: wallet.id,
      kind: "HOLD",
      balanceDelta: 0n,
      heldDelta: maximumMinor,
      effectKey: `hold:${hold.id}`,
      holdId: hold.id,
    });
  }
  return { holdId: hold.id, usageId: usage.id, maximumMinor, existing: false };
}

/** Provider callers must own a NEW reservation; a retry may inspect a hold but may not call twice. */
export async function reserveForCall(
  tx: Tx,
  merchantId: string,
  input: Parameters<typeof reserve>[2],
): Promise<Reservation> {
  const reservation = await reserve(tx, merchantId, input);
  if (reservation.existing) throw new ConflictException("provider call already in progress");
  return reservation;
}

/**
 * Releases expired holds whose provider call never reported anything (usage still PENDING), bounded per call.
 * Holds marked PENDING_RECONCILIATION (indeterminate provider result) are kept until reconciled (FR-09.04).
 * Caller holds the wallet lock (lock order wallet → hold).
 */
export async function releaseExpiredHolds(
  tx: Tx,
  merchantId: string,
  walletId: string,
  limit = 20,
): Promise<number> {
  const expired = await tx.$queryRaw<{ id: string; maximum_minor: bigint }[]>`
    SELECT h.id, h.maximum_minor FROM credit_holds h
    JOIN usage_records u ON u.merchant_id = h.merchant_id AND u.hold_id = h.id
    WHERE h.merchant_id = ${merchantId}::uuid AND h.state = 'HELD' AND h.expires_at < now() AND u.status = 'PENDING'
    ORDER BY h.id LIMIT ${limit} FOR UPDATE OF h`;
  for (const h of expired) {
    await tx.usageRecord.updateMany({
      where: { merchantId, holdId: h.id, status: "PENDING" },
      data: { status: "NO_CHARGE", chargeMinor: 0n },
    });
    await tx.creditHold.update({
      where: { id: h.id },
      data: { state: "RELEASED", settledAt: new Date() },
    });
    if (h.maximum_minor > 0n) {
      await ledger(tx, {
        merchantId,
        walletId,
        kind: "HOLD_RELEASE",
        balanceDelta: 0n,
        heldDelta: -h.maximum_minor,
        effectKey: `release:${h.id}`,
        holdId: h.id,
      });
    }
  }
  return expired.length;
}

async function lockHold(tx: Tx, merchantId: string, holdId: string) {
  const rows = await tx.$queryRaw<
    { id: string; state: string; maximum_minor: bigint; wallet_id: string }[]
  >`
    SELECT id, state, maximum_minor, wallet_id FROM credit_holds
    WHERE merchant_id = ${merchantId}::uuid AND id = ${holdId}::uuid FOR UPDATE`;
  const hold = rows[0];
  if (!hold) throw new NotFoundException("hold not found");
  const usage = await tx.usageRecord.findUniqueOrThrow({
    where: { merchantId_holdId: { merchantId, holdId } },
    select: {
      id: true,
      usageChargeLineAsUsages: {
        select: {
          id: true,
          category: true,
          reservedUnits: true,
          unitPriceMinor: true,
          unitsPerPrice: true,
        },
      },
    },
  });
  return { hold, usage };
}

export interface ActualUsage {
  category: RateCategory;
  /** Units reported by the provider. Never estimated. */
  units: bigint;
}

/**
 * Settles reported provider usage at the captured rates and releases the rest of the hold, once. Usage above
 * the reserved bound is charged only up to the bound and flagged for reconciliation (never a negative balance).
 */
export async function settle(
  tx: Tx,
  merchantId: string,
  holdId: string,
  actual: ActualUsage[],
  providerCallId: string | null,
): Promise<{ chargeMinor: bigint; alreadySettled: boolean; exceededBound: boolean }> {
  await lockWallet(tx, merchantId);
  const { hold, usage } = await lockHold(tx, merchantId, holdId);
  if (hold.state !== "HELD") {
    const done = await tx.usageRecord.findUniqueOrThrow({
      where: { id: usage.id },
      select: { chargeMinor: true },
    });
    return { chargeMinor: done.chargeMinor, alreadySettled: true, exceededBound: false };
  }
  // Missing/malformed provider usage is not evidence of zero cost. Keep the conservative hold
  // until complete usage can be reconciled; never silently drop categories or sum duplicate reports.
  const categories = new Set(usage.usageChargeLineAsUsages.map((line) => line.category));
  const complete =
    actual.length === categories.size &&
    new Set(actual.map((line) => line.category)).size === categories.size &&
    actual.every((line) => categories.has(line.category) && line.units >= 0n);
  if (!complete) {
    await tx.usageRecord.update({
      where: { id: usage.id },
      data: { status: "PENDING_RECONCILIATION" },
    });
    return { chargeMinor: 0n, alreadySettled: false, exceededBound: false };
  }
  let charge = 0n;
  let exceeded = false;
  // Claim the global provider identity before recording billable usage. RLS intentionally prevents
  // looking up another store's record; the unique index arbitrates even concurrent cross-store claims.
  // Only this one-column update is recoverable. Other failures still roll back the entire transaction.
  let duplicate = false;
  if (providerCallId !== null) {
    await tx.$executeRaw`SAVEPOINT settle_call_id`;
    try {
      await tx.usageRecord.update({
        where: { id: usage.id },
        data: { providerCallId },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT settle_call_id`;
      duplicate = true;
    }
    await tx.$executeRaw`RELEASE SAVEPOINT settle_call_id`;
  }
  // A duplicate is uncertain attribution, not a new billable call. Leave billable counters at zero,
  // clear the hold without charging again, and flag uncertainty without revealing the other tenant.
  for (const line of duplicate ? [] : usage.usageChargeLineAsUsages) {
    const reported = actual
      .filter((a) => a.category === line.category)
      .reduce((s, a) => s + a.units, 0n);
    const billable = reported > line.reservedUnits ? line.reservedUnits : reported;
    if (reported > line.reservedUnits) exceeded = true;
    const lineCharge = chargeFor(billable, line.unitPriceMinor, line.unitsPerPrice);
    charge += lineCharge;
    await tx.usageChargeLine.update({
      where: { id: line.id },
      data: { billableUnits: billable, chargeMinor: lineCharge },
    });
  }
  if (charge > hold.maximum_minor) charge = hold.maximum_minor; // rounding cannot exceed the hold
  await tx.usageRecord.update({
    where: { id: usage.id },
    data: {
      status: exceeded || duplicate ? "PENDING_RECONCILIATION" : "SETTLED",
      chargeMinor: charge,
    },
  });
  await tx.creditHold.update({
    where: { id: hold.id },
    data: { state: "SETTLED", settledAt: new Date() },
  });
  if (charge > 0n) {
    await ledger(tx, {
      merchantId,
      walletId: hold.wallet_id,
      kind: "CHARGE",
      balanceDelta: -charge,
      heldDelta: -charge,
      effectKey: `charge:${hold.id}`,
      holdId: hold.id,
      usageId: usage.id,
    });
  }
  const rest = hold.maximum_minor - charge;
  if (rest > 0n) {
    await ledger(tx, {
      merchantId,
      walletId: hold.wallet_id,
      kind: "HOLD_RELEASE",
      balanceDelta: 0n,
      heldDelta: -rest,
      effectKey: `release:${hold.id}`,
      holdId: hold.id,
    });
  }
  return { chargeMinor: charge, alreadySettled: false, exceededBound: exceeded };
}

/** Releases the whole hold when the provider certainly did not bill (e.g. request rejected before processing). */
export async function release(tx: Tx, merchantId: string, holdId: string): Promise<boolean> {
  await lockWallet(tx, merchantId);
  const { hold, usage } = await lockHold(tx, merchantId, holdId);
  if (hold.state !== "HELD") return false;
  await tx.usageRecord.update({
    where: { id: usage.id },
    data: { status: "NO_CHARGE", chargeMinor: 0n },
  });
  await tx.creditHold.update({
    where: { id: hold.id },
    data: { state: "RELEASED", settledAt: new Date() },
  });
  if (hold.maximum_minor > 0n) {
    await ledger(tx, {
      merchantId,
      walletId: hold.wallet_id,
      kind: "HOLD_RELEASE",
      balanceDelta: 0n,
      heldDelta: -hold.maximum_minor,
      effectKey: `release:${hold.id}`,
      holdId: hold.id,
    });
  }
  return true;
}

/**
 * Indeterminate provider result (timeout, crash): keep the conservative hold and mark the usage for
 * reconciliation; never invent usage (FR-09.04).
 */
export async function markIndeterminate(tx: Tx, merchantId: string, holdId: string): Promise<void> {
  await lockWallet(tx, merchantId);
  const { hold } = await lockHold(tx, merchantId, holdId);
  if (hold.state !== "HELD") return;
  await tx.usageRecord.updateMany({
    where: { merchantId, holdId, status: "PENDING" },
    data: { status: "PENDING_RECONCILIATION" },
  });
}
