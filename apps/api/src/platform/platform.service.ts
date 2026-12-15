import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Actor, PlatformActor } from "../auth/actor.js";
import { normalizeEmail } from "../auth/auth.service.js";
import { audit } from "../common/audit.js";
import { lockPlatformActor } from "../common/authority.js";
import { hashInviteToken, INVITE_TTL_MS, newInviteToken } from "../common/invite-token.js";
import { PrismaService } from "../database/prisma.service.js";

@Injectable()
export class PlatformService {
  constructor(private readonly prisma: PrismaService) {}

  /** FR-01.08 store directory: minimal operational metadata only (no business data, no contact data). */
  async storeDirectory(limit: number, before?: Date) {
    const stores = await this.prisma.merchant.findMany({
      where: before ? { createdAt: { lt: before } } : {},
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        createdAt: true,
        owner: { select: { status: true } },
      },
    });
    return stores.map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      status: s.status,
      createdAt: s.createdAt,
      ownerAccountStatus: s.owner.status,
    }));
  }

  async listStaff() {
    const roles = await this.prisma.platformRole.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        role: true,
        revokedAt: true,
        user: { select: { email: true, status: true } },
      },
    });
    return roles.map((r) => ({
      id: r.id,
      role: r.role,
      email: r.user.email,
      accountStatus: r.user.status,
      revokedAt: r.revokedAt,
    }));
  }

  async listInvitations() {
    return this.prisma.platformInvite.findMany({
      where: { usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { expiresAt: "desc" },
      select: { id: true, email: true, expiresAt: true },
    });
  }

  async invite(
    actor: PlatformActor,
    rawEmail: string,
  ): Promise<{ id: string; token: string; expiresAt: Date }> {
    const email = normalizeEmail(rawEmail);
    return this.prisma.$transaction(async (tx) => {
      await lockPlatformActor(tx, actor, ["PLATFORM_OWNER"]);
      const pending = await tx.platformInvite.findFirst({
        where: { email, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (pending) throw new ConflictException("an invitation is already pending");
      const { token, hash } = newInviteToken();
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
      const created = await tx.platformInvite.create({
        data: { inviterId: actor.userId, email, tokenHash: hash, expiresAt },
        select: { id: true },
      });
      await audit(tx, {
        actorUserId: actor.userId,
        actorScope: "PLATFORM",
        action: "platform.staff_invite",
        resourceType: "platform_invite",
        resourceId: created.id,
        outcome: "SUCCESS",
      });
      return { id: created.id, token, expiresAt };
    });
  }

  async revokeInvitation(actor: PlatformActor, inviteId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockPlatformActor(tx, actor, ["PLATFORM_OWNER"]);
      const updated = await tx.platformInvite.updateMany({
        where: { id: inviteId, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (updated.count !== 1) throw new NotFoundException();
      await audit(tx, {
        actorUserId: actor.userId,
        actorScope: "PLATFORM",
        action: "platform.staff_invite_revoke",
        resourceType: "platform_invite",
        resourceId: inviteId,
        outcome: "SUCCESS",
      });
    });
  }

  /** Revokes Platform Staff (BR-19: effective on the next request via session version bump). */
  async revokeStaff(actor: PlatformActor, roleId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockPlatformActor(tx, actor, ["PLATFORM_OWNER"]);
      const role = await tx.platformRole.findUnique({
        where: { id: roleId },
        select: { id: true, role: true, userId: true, revokedAt: true },
      });
      if (!role) throw new NotFoundException();
      if (role.role !== "PLATFORM_STAFF")
        throw new ForbiddenException("only platform staff can be revoked");
      if (role.revokedAt) return;
      await tx.$queryRaw`SELECT id FROM user_accounts WHERE id = ${role.userId}::uuid FOR UPDATE`;
      await tx.platformRole.update({ where: { id: role.id }, data: { revokedAt: new Date() } });
      await tx.$executeRaw`
        UPDATE user_accounts SET session_version = session_version + 1 WHERE id = ${role.userId}::uuid`;
      await audit(tx, {
        actorUserId: actor.userId,
        actorScope: "PLATFORM",
        action: "platform.staff_revoke",
        resourceType: "platform_role",
        resourceId: role.id,
        outcome: "SUCCESS",
      });
    });
  }

  /** Accepts a Platform Staff invitation for the signed-in account with the invited email and no role. */
  async acceptInvitation(actor: Actor, token: string): Promise<{ role: "PLATFORM_STAFF" }> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { status: string; session_version: bigint; email: string }[]
      >`
        SELECT status, session_version, email::text AS email FROM user_accounts
        WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const account = locked[0];
      if (
        !account ||
        account.status !== "ACTIVE" ||
        account.session_version.toString() !== actor.sessionVersion
      ) {
        throw new UnauthorizedException();
      }
      const invites = await tx.$queryRaw<
        {
          id: string;
          email: string;
          expired: boolean;
          used_at: Date | null;
          revoked_at: Date | null;
        }[]
      >`SELECT id, email::text AS email, expires_at <= now() AS expired, used_at, revoked_at FROM platform_invites
        WHERE token_hash = ${hashInviteToken(token)} FOR UPDATE`;
      const invite = invites[0];
      if (!invite) throw new NotFoundException("invitation not found");
      if (invite.used_at || invite.revoked_at || invite.expired) {
        throw new GoneException("invitation is no longer valid");
      }
      if (normalizeEmail(invite.email) !== normalizeEmail(account.email)) {
        throw new ForbiddenException("invitation was issued to another email");
      }
      const member = await tx.merchantMember.findFirst({
        where: { userId: actor.userId, revokedAt: null },
      });
      const role = await tx.platformRole.findFirst({
        where: { userId: actor.userId, revokedAt: null },
      });
      if (member || role) throw new ForbiddenException("account already has a role");
      const created = await tx.platformRole.create({
        data: { userId: actor.userId, role: "PLATFORM_STAFF" },
        select: { id: true },
      });
      await tx.platformInvite.update({
        where: { id: invite.id },
        data: { usedAt: new Date(), acceptedUserId: actor.userId },
      });
      await audit(tx, {
        actorUserId: actor.userId,
        actorScope: "PLATFORM",
        action: "platform.staff_join",
        resourceType: "platform_role",
        resourceId: created.id,
        outcome: "SUCCESS",
      });
      return { role: "PLATFORM_STAFF" as const };
    });
  }

  /** Platform audit history (Platform Owner only; enforced by the route and the read policy). */
  async auditHistory(limit: number, before?: Date) {
    return this.prisma.withPlatformAuditRead((tx) =>
      tx.auditLog.findMany({
        where: { merchantId: null, ...(before ? { createdAt: { lt: before } } : {}) },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true,
          actorUserId: true,
          actorScope: true,
          action: true,
          resourceType: true,
          resourceId: true,
          outcome: true,
          createdAt: true,
        },
      }),
    );
  }
}
