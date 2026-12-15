import { ConflictException } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";

export type MovementKind = "RECEIPT" | "ADJUSTMENT" | "RESERVE" | "RELEASE" | "SALE";

export interface Movement {
  merchantId: string;
  inventoryId: string;
  kind: MovementKind;
  unsoldDelta: number;
  reservedDelta: number;
  /** Idempotency key, unique per store: the same effect is applied at most once. */
  effectKey: string;
  orderItemId?: string | null;
  actorMemberId?: string | null;
}

export interface InventoryLevels {
  unsoldQty: number;
  reservedQty: number;
}

export class InsufficientStockError extends ConflictException {
  constructor() {
    super("not enough available stock");
  }
}

/**
 * The only way inventory changes (FR-02.03/04, BR-03/05). In the caller's transaction (tenant context set):
 * 1. append the movement; a duplicate effect key with the same payload is a no-op (returns applied=false),
 *    a duplicate key with a different payload is a conflict;
 * 2. apply the deltas with a conditional update that keeps 0 <= reserved <= unsold, or throw (the whole
 *    transaction, including the movement, rolls back).
 * Callers that touch several inventories lock them in ascending id order first.
 */
export async function applyMovement(
  tx: Prisma.TransactionClient,
  m: Movement,
): Promise<{ applied: boolean; levels: InventoryLevels }> {
  const inserted = await tx.stockMovement.createMany({
    data: {
      merchantId: m.merchantId,
      inventoryId: m.inventoryId,
      kind: m.kind,
      unsoldDelta: m.unsoldDelta,
      reservedDelta: m.reservedDelta,
      effectKey: m.effectKey,
      orderItemId: m.orderItemId ?? null,
      actorMemberId: m.actorMemberId ?? null,
    },
    skipDuplicates: true,
  });

  if (inserted.count === 0) {
    const existing = await tx.stockMovement.findUnique({
      where: { merchantId_effectKey: { merchantId: m.merchantId, effectKey: m.effectKey } },
      select: {
        inventoryId: true,
        kind: true,
        unsoldDelta: true,
        reservedDelta: true,
        orderItemId: true,
      },
    });
    const same =
      existing &&
      existing.inventoryId === m.inventoryId &&
      existing.kind === m.kind &&
      existing.unsoldDelta === m.unsoldDelta &&
      existing.reservedDelta === m.reservedDelta &&
      existing.orderItemId === (m.orderItemId ?? null);
    if (!same) throw new ConflictException("idempotency key reused with a different request");
    return { applied: false, levels: await currentLevels(tx, m.merchantId, m.inventoryId) };
  }

  const rows = await tx.$queryRaw<{ unsold_qty: number; reserved_qty: number }[]>`
    UPDATE inventories
       SET unsold_qty = unsold_qty + ${m.unsoldDelta}::int,
           reserved_qty = reserved_qty + ${m.reservedDelta}::int,
           updated_at = now()
     WHERE merchant_id = ${m.merchantId}::uuid AND id = ${m.inventoryId}::uuid
       AND reserved_qty + ${m.reservedDelta}::int >= 0
       AND unsold_qty + ${m.unsoldDelta}::int >= reserved_qty + ${m.reservedDelta}::int
    RETURNING unsold_qty, reserved_qty`;
  const row = rows[0];
  if (!row) throw new InsufficientStockError();
  return { applied: true, levels: { unsoldQty: row.unsold_qty, reservedQty: row.reserved_qty } };
}

async function currentLevels(
  tx: Prisma.TransactionClient,
  merchantId: string,
  inventoryId: string,
): Promise<InventoryLevels> {
  const inv = await tx.inventory.findFirstOrThrow({
    where: { merchantId, id: inventoryId },
    select: { unsoldQty: true, reservedQty: true },
  });
  return { unsoldQty: inv.unsoldQty, reservedQty: inv.reservedQty };
}
