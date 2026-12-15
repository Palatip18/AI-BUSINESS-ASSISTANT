import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Actor, StoreActor } from "../auth/actor.js";
import { normalizeEmail } from "../auth/auth.service.js";
import { audit } from "../common/audit.js";
import { lockStoreActor } from "../common/authority.js";
import { hashInviteToken, INVITE_TTL_MS, newInviteToken } from "../common/invite-token.js";
import { PrismaService } from "../database/prisma.service.js";

export interface StoreSettingsView {
  storeName: string;
  holdMinutes: number;
  salesPolicy: string | null;
  paymentPolicy: string | null;
  shippingPolicy: string | null;
  /** Satang. null = not configured (orders cannot be confirmed); 0 = free shipping. */
  shippingFeeMinor: number | null;
  freeShippingMinSubtotalMinor: number | null;
  bankInstruction: string | null;
  aiEnabled: boolean;
}

export type StoreSettingsUpdate = Omit<StoreSettingsView, "aiEnabled">;

const toNumber = (v: bigint | null) => (v === null ? null : Number(v));
const toBigInt = (v: number | null) => (v === null ? null : BigInt(v));

@Injectable()
export class StoreService {
  constructor(private readonly prisma: PrismaService) {}

  async getSettings(actor: StoreActor): Promise<StoreSettingsView> {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const s = await tx.merchantSettings.findUniqueOrThrow({
        where: { merchantId: actor.merchantId },
      });
      return {
        storeName: actor.storeName,
        holdMinutes: s.holdMinutes,
        salesPolicy: s.salesPolicy,
        paymentPolicy: s.paymentPolicy,
        shippingPolicy: s.shippingPolicy,
        shippingFeeMinor: toNumber(s.shippingFeeMinor),
        freeShippingMinSubtotalMinor: toNumber(s.freeShippingMinSubtotalMinor),
        bankInstruction: s.bankInstruction,
        aiEnabled: s.aiEnabled,
      };
    });
  }

  /** FR-01.03 store settings (Owner). AI enablement is changed by the AI module, not here. */
  async updateSettings(actor: StoreActor, input: StoreSettingsUpdate): Promise<StoreSettingsView> {
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      await tx.merchant.update({
        where: { id: actor.merchantId },
        data: { name: input.storeName },
      });
      await tx.merchantSettings.update({
        where: { merchantId: actor.merchantId },
        data: {
          holdMinutes: input.holdMinutes,
          salesPolicy: input.salesPolicy,
          paymentPolicy: input.paymentPolicy,
          shippingPolicy: input.shippingPolicy,
          shippingFeeMinor: toBigInt(input.shippingFeeMinor),
          freeShippingMinSubtotalMinor: toBigInt(input.freeShippingMinSubtotalMinor),
          bankInstruction: input.bankInstruction,
          updatedAt: new Date(),
        },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "store.settings_update",
        resourceType: "merchant_settings",
        resourceId: actor.merchantId,
        outcome: "SUCCESS",
      });
    });
    return this.getSettings({ ...actor, storeName: input.storeName });
  }

  async listMembers(actor: StoreActor) {
    const rows = await this.prisma.merchantMember.findMany({
      where: { merchantId: actor.merchantId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        role: true,
        createdAt: true,
        revokedAt: true,
        user: { select: { email: true } },
      },
    });
    return rows.map((m) => ({
      id: m.id,
      email: m.user.email,
      role: m.role,
      joinedAt: m.createdAt,
      revokedAt: m.revokedAt,
    }));
  }

  async listInvitations(actor: StoreActor) {
    return this.prisma.merchantInvite.findMany({
      where: {
        merchantId: actor.merchantId,
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { expiresAt: "desc" },
      select: { id: true, email: true, expiresAt: true },
    });
  }

  /** Creates an expiring single-use invitation; the token is returned once and only its hash is stored. */
  async invite(
    actor: StoreActor,
    rawEmail: string,
  ): Promise<{ id: string; token: string; expiresAt: Date }> {
    const email = normalizeEmail(rawEmail);
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const activeMember = await tx.merchantMember.findFirst({
        where: { merchantId: actor.merchantId, revokedAt: null, user: { email } },
        select: { id: true },
      });
      if (activeMember) throw new ConflictException("already a member");
      const pending = await tx.merchantInvite.findFirst({
        where: {
          merchantId: actor.merchantId,
          email,
          usedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (pending) throw new ConflictException("an invitation is already pending");
      const { token, hash } = newInviteToken();
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
      const created = await tx.merchantInvite.create({
        data: {
          merchantId: actor.merchantId,
          inviterId: actor.memberId,
          email,
          tokenHash: hash,
          expiresAt,
        },
        select: { id: true },
      });
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "store.staff_invite",
        resourceType: "merchant_invite",
        resourceId: created.id,
        outcome: "SUCCESS",
      });
      return { id: created.id, token, expiresAt };
    });
  }

  async revokeInvitation(actor: StoreActor, inviteId: string): Promise<void> {
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const updated = await tx.merchantInvite.updateMany({
        where: { id: inviteId, merchantId: actor.merchantId, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (updated.count !== 1) throw new NotFoundException();
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "store.staff_invite_revoke",
        resourceType: "merchant_invite",
        resourceId: inviteId,
        outcome: "SUCCESS",
      });
    });
  }

  /**
   * Revokes a STAFF membership (Owner decision: immediate loss of access, history kept). The affected
   * account's session version is bumped in the same transaction, so its next request is rejected.
   */
  async revokeMember(actor: StoreActor, memberId: string): Promise<void> {
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      await lockStoreActor(tx, actor, ["OWNER"]);
      const member = await tx.merchantMember.findFirst({
        where: { id: memberId, merchantId: actor.merchantId },
        select: { id: true, role: true, userId: true, revokedAt: true },
      });
      if (!member) throw new NotFoundException();
      if (member.role !== "STAFF")
        throw new ForbiddenException("only staff memberships can be revoked");
      if (member.revokedAt) return;
      await tx.$queryRaw`SELECT id FROM user_accounts WHERE id = ${member.userId}::uuid FOR UPDATE`;
      await tx.merchantMember.update({ where: { id: member.id }, data: { revokedAt: new Date() } });
      await tx.$executeRaw`
        UPDATE user_accounts SET session_version = session_version + 1 WHERE id = ${member.userId}::uuid`;
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "store.staff_revoke",
        resourceType: "merchant_member",
        resourceId: member.id,
        outcome: "SUCCESS",
      });
    });
  }

  /**
   * Accepts a store invitation for the signed-in account (FR-01.01): token valid, unexpired, unused, issued
   * to this account's email, account has no active membership or platform role. Rejoining the same store
   * after revocation is allowed; joining another store is refused by the database (no transfer).
   */
  async acceptInvitation(
    actor: Actor,
    token: string,
  ): Promise<{ store: { id: string; name: string } }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          { status: string; session_version: bigint; email: string }[]
        >`
          SELECT status, session_version, email FROM user_accounts WHERE id = ${actor.userId}::uuid FOR UPDATE`;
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
            merchant_id: string;
            email: string;
            expired: boolean;
            used_at: Date | null;
            revoked_at: Date | null;
          }[]
        >`SELECT id, merchant_id, email::text AS email, expires_at <= now() AS expired, used_at, revoked_at FROM merchant_invites
          WHERE token_hash = ${hashInviteToken(token)} FOR UPDATE`;
        const invite = invites[0];
        if (!invite) throw new NotFoundException("invitation not found");
        if (invite.used_at || invite.revoked_at || invite.expired) {
          throw new GoneException("invitation is no longer valid");
        }
        if (normalizeEmail(invite.email) !== normalizeEmail(account.email)) {
          throw new ForbiddenException("invitation was issued to another email");
        }
        const active = await tx.merchantMember.findFirst({
          where: { userId: actor.userId, revokedAt: null },
        });
        const platform = await tx.platformRole.findFirst({
          where: { userId: actor.userId, revokedAt: null },
        });
        if (active || platform) throw new ForbiddenException("account already has a role");

        const member = await tx.merchantMember.create({
          data: { merchantId: invite.merchant_id, userId: actor.userId, role: "STAFF" },
          select: { id: true, merchant: { select: { id: true, name: true } } },
        });
        await tx.merchantInvite.update({
          where: { id: invite.id },
          data: { usedAt: new Date(), acceptedMemberId: member.id },
        });
        await tx.$executeRaw`SELECT set_config('app.merchant_id', ${invite.merchant_id}, true)`;
        await audit(tx, {
          merchantId: invite.merchant_id,
          actorUserId: actor.userId,
          actorScope: "STORE",
          action: "store.staff_join",
          resourceType: "merchant_member",
          resourceId: member.id,
          outcome: "SUCCESS",
        });
        return { store: member.merchant };
      });
    } catch (e) {
      // Single-store trigger: the account already belongs (or belonged) to another store.
      if (e instanceof Error && /another store/.test(e.message)) {
        throw new ForbiddenException("account belongs to another store");
      }
      throw e;
    }
  }

  async auditHistory(actor: StoreActor, limit: number, before?: Date) {
    return this.prisma.withTenant(actor.merchantId, (tx) =>
      tx.auditLog.findMany({
        where: { merchantId: actor.merchantId, ...(before ? { createdAt: { lt: before } } : {}) },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true,
          action: true,
          resourceType: true,
          resourceId: true,
          outcome: true,
          actorUserId: true,
          createdAt: true,
        },
      }),
    );
  }
}
