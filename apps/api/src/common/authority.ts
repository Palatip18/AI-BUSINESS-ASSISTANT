import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import type { PlatformActor, PlatformRoleName, StoreActor, StoreRole } from "../auth/actor.js";

/**
 * Data Dictionary session rule: privileged writes lock the actor's account row and re-check session and role
 * inside the mutation transaction, so a revocation that commits first is always observed.
 */
export async function lockStoreActor(
  tx: Prisma.TransactionClient,
  actor: StoreActor,
  roles: StoreRole[],
): Promise<void> {
  const rows = await tx.$queryRaw<{ ok: boolean }[]>`
    SELECT (u.status = 'ACTIVE' AND u.session_version = ${actor.sessionVersion}::bigint
            AND m.revoked_at IS NULL AND m.role = ANY(${roles}::text[]) AND s.status = 'ACTIVE') AS ok
    FROM user_accounts u
    JOIN merchant_members m ON m.user_id = u.id AND m.id = ${actor.memberId}::uuid
    JOIN merchants s ON s.id = m.merchant_id AND s.id = ${actor.merchantId}::uuid
    WHERE u.id = ${actor.userId}::uuid
    FOR UPDATE OF u`;
  if (!rows[0]) throw new UnauthorizedException();
  if (!rows[0].ok) throw new ForbiddenException();
}

export async function lockPlatformActor(
  tx: Prisma.TransactionClient,
  actor: PlatformActor,
  roles: PlatformRoleName[],
): Promise<void> {
  const rows = await tx.$queryRaw<{ ok: boolean }[]>`
    SELECT (u.status = 'ACTIVE' AND u.session_version = ${actor.sessionVersion}::bigint
            AND r.revoked_at IS NULL AND r.role = ANY(${roles}::text[])) AS ok
    FROM user_accounts u
    JOIN platform_roles r ON r.user_id = u.id AND r.id = ${actor.platformRoleId}::uuid
    WHERE u.id = ${actor.userId}::uuid
    FOR UPDATE OF u`;
  if (!rows[0]) throw new UnauthorizedException();
  if (!rows[0].ok) throw new ForbiddenException();
}
