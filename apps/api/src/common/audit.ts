import type { Prisma } from "../generated/prisma/client.js";

export interface AuditEntry {
  merchantId?: string | null;
  actorUserId?: string | null;
  actorScope: "STORE" | "PLATFORM" | "ACCOUNT" | "SYSTEM";
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: "SUCCESS" | "DENIED" | "FAILED";
  /** Stable identifiers and states only: never secrets, tokens, message text or personal data. */
  metadata?: Prisma.InputJsonObject;
}

/**
 * Appends a sanitized audit entry inside the caller's transaction. For store entries the transaction must
 * already carry that store's row-level-security context; platform/account entries must have no store context.
 */
export async function audit(tx: Prisma.TransactionClient, entry: AuditEntry): Promise<void> {
  // createMany: no RETURNING, because platform/account entries are deliberately not readable by the runtime role.
  await tx.auditLog.createMany({
    data: {
      merchantId: entry.merchantId ?? null,
      actorUserId: entry.actorUserId ?? null,
      actorScope: entry.actorScope,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      outcome: entry.outcome,
      metadata: entry.metadata ?? {},
    },
  });
}
