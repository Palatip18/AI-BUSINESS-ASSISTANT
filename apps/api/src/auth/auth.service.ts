import { randomBytes, randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CookieOptions, Request, Response } from "express";
import { audit } from "../common/audit.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import type { Actor, PlatformRoleName, StoreRole } from "./actor.js";
import { dummyPasswordHash, hashPassword, verifyPassword } from "./password.js";
import { csrfToken, type SessionClaims, signSession, verifySession } from "./session-token.js";

export interface SessionView {
  user: { id: string; email: string };
  scope: "none" | "store" | "platform" | "blocked";
  store?: { id: string; name: string; role: StoreRole };
  platformRole?: PlatformRoleName;
  csrfToken: string;
}

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Failed logins allowed per email address per window (known and unknown emails alike). */
const LOGIN_FAILURES_PER_EMAIL = 5;
const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;

@Injectable()
export class AuthService {
  // In-memory, per API instance: several instances need a shared store (see deployment notes).
  private readonly loginFailures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get secret(): string {
    return this.config.get("SESSION_SECRET", { infer: true });
  }

  /** `__Host-` prefix pins the cookie to this host, path / and HTTPS when cookies are secure. */
  get cookieName(): string {
    return this.config.get("COOKIE_SECURE", { infer: true }) ? "__Host-aba_session" : "aba_session";
  }

  cookieOptions(maxAgeMs?: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get("COOKIE_SECURE", { infer: true }),
      sameSite: "lax", // lax so the Google OIDC redirect back to the site carries the session for linking
      path: "/",
      ...(maxAgeMs === undefined ? {} : { maxAge: maxAgeMs }),
    };
  }

  readSessionCookie(req: Request): SessionClaims | null {
    const cookies = req.cookies as Record<string, string> | undefined;
    return verifySession(cookies?.[this.cookieName], this.secret, Math.floor(Date.now() / 1000));
  }

  /** Issues the application session cookie for an account at its current session version. */
  setSession(res: Response, user: { id: string; sessionVersion: bigint }): SessionClaims {
    const ttlSeconds = this.config.get("SESSION_TTL_HOURS", { infer: true }) * 3600;
    const claims: SessionClaims = {
      userId: user.id,
      sessionVersion: user.sessionVersion.toString(),
      expiresAt: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    res.cookie(
      this.cookieName,
      signSession(claims, this.secret),
      this.cookieOptions(ttlSeconds * 1000),
    );
    return claims;
  }

  clearSession(res: Response): void {
    res.clearCookie(this.cookieName, this.cookieOptions());
  }

  /**
   * Resolves the caller from the database: account must be ACTIVE with the same session version as the
   * cookie; membership and platform role are read now, so revocation applies to the next request.
   */
  async loadActor(claims: SessionClaims): Promise<Actor | null> {
    const user = await this.prisma.userAccount.findUnique({
      where: { id: claims.userId },
      select: {
        id: true,
        email: true,
        status: true,
        sessionVersion: true,
        merchantMemberAsUsers: {
          where: { revokedAt: null },
          select: {
            id: true,
            role: true,
            merchant: { select: { id: true, name: true, status: true } },
          },
        },
        platformRoleAsUsers: { where: { revokedAt: null }, select: { id: true, role: true } },
      },
    });
    if (
      !user ||
      user.status !== "ACTIVE" ||
      user.sessionVersion.toString() !== claims.sessionVersion
    ) {
      return null;
    }
    const base = { userId: user.id, email: user.email, sessionVersion: claims.sessionVersion };
    const member = user.merchantMemberAsUsers[0];
    if (member) {
      if (member.merchant.status !== "ACTIVE") return { ...base, kind: "blocked" };
      return {
        ...base,
        kind: "store",
        merchantId: member.merchant.id,
        memberId: member.id,
        role: member.role as StoreRole,
        storeName: member.merchant.name,
      };
    }
    const platform = user.platformRoleAsUsers[0];
    if (platform) {
      return {
        ...base,
        kind: "platform",
        platformRoleId: platform.id,
        role: platform.role as PlatformRoleName,
      };
    }
    return { ...base, kind: "none" };
  }

  sessionView(actor: Actor): SessionView {
    const view: SessionView = {
      user: { id: actor.userId, email: actor.email },
      scope: actor.kind,
      csrfToken: csrfToken(actor, this.secret),
    };
    if (actor.kind === "store")
      view.store = { id: actor.merchantId, name: actor.storeName, role: actor.role };
    if (actor.kind === "platform") view.platformRole = actor.role;
    return view;
  }

  async register(email: string, password: string): Promise<{ id: string; sessionVersion: bigint }> {
    const passwordHash = await hashPassword(password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.userAccount.create({
          data: { email: normalizeEmail(email), passwordHash },
          select: { id: true, sessionVersion: true },
        });
        await audit(tx, {
          actorUserId: user.id,
          actorScope: "ACCOUNT",
          action: "account.register",
          resourceType: "user_account",
          resourceId: user.id,
          outcome: "SUCCESS",
          metadata: { method: "password" },
        });
        return user;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException("registration failed");
      throw e;
    }
  }

  /** Same response and similar timing for unknown email, wrong password, no password and disabled account. */
  async login(email: string, password: string): Promise<{ id: string; sessionVersion: bigint }> {
    const key = normalizeEmail(email);
    const now = Date.now();
    const failures = this.loginFailures.get(key);
    if (failures && failures.resetAt > now && failures.count >= LOGIN_FAILURES_PER_EMAIL) {
      throw new HttpException("too many attempts, try again later", HttpStatus.TOO_MANY_REQUESTS);
    }
    const user = await this.prisma.userAccount.findUnique({
      where: { email: key },
      select: { id: true, passwordHash: true, status: true, sessionVersion: true },
    });
    const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyPasswordHash()));
    if (!user || !user.passwordHash || !ok || user.status !== "ACTIVE") {
      this.recordLoginFailure(key, now);
      throw new UnauthorizedException("invalid email or password");
    }
    this.loginFailures.delete(key);
    return { id: user.id, sessionVersion: user.sessionVersion };
  }

  private recordLoginFailure(key: string, now: number): void {
    if (this.loginFailures.size > 10_000) {
      for (const [k, v] of this.loginFailures) if (v.resetAt <= now) this.loginFailures.delete(k);
    }
    const current = this.loginFailures.get(key);
    if (!current || current.resetAt <= now) {
      this.loginFailures.set(key, { count: 1, resetAt: now + LOGIN_FAILURE_WINDOW_MS });
    } else {
      current.count += 1;
    }
  }

  /**
   * Account-wide logout (Phase 1 decision): bumps the session version only if it still equals the
   * caller's, so a replayed stale request cannot advance a newer session generation.
   */
  async logout(actor: Actor): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const bumped = await tx.$executeRaw`
        UPDATE user_accounts SET session_version = session_version + 1
        WHERE id = ${actor.userId}::uuid AND session_version = ${actor.sessionVersion}::bigint`;
      if (bumped === 1) {
        await audit(tx, {
          actorUserId: actor.userId,
          actorScope: "ACCOUNT",
          action: "account.logout_all_devices",
          resourceType: "user_account",
          resourceId: actor.userId,
          outcome: "SUCCESS",
        });
      }
    });
  }

  /**
   * FR-01.01 / BR-01: creates exactly one store with its OWNER membership, settings, wallet and default
   * (disabled) report schedule in one transaction. Repeating returns the existing store.
   */
  async onboard(
    actor: Actor,
    storeName: string,
  ): Promise<{ store: { id: string; name: string }; created: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the account and re-check session and roles inside the mutation transaction.
      const locked = await tx.$queryRaw<{ status: string; session_version: bigint }[]>`
        SELECT status, session_version FROM user_accounts WHERE id = ${actor.userId}::uuid FOR UPDATE`;
      const account = locked[0];
      if (
        !account ||
        account.status !== "ACTIVE" ||
        account.session_version.toString() !== actor.sessionVersion
      ) {
        throw new UnauthorizedException();
      }
      const memberships = await tx.merchantMember.findMany({
        where: { userId: actor.userId },
        select: { revokedAt: true, role: true, merchant: { select: { id: true, name: true } } },
      });
      const active = memberships.find((m) => m.revokedAt === null);
      if (active?.role === "OWNER") return { store: active.merchant, created: false };
      if (memberships.length > 0)
        throw new ForbiddenException("account already belongs to a store");
      const platformRole = await tx.platformRole.findFirst({
        where: { userId: actor.userId, revokedAt: null },
      });
      if (platformRole) throw new ForbiddenException("platform accounts cannot own a store");

      const merchantId = randomUUID();
      const slug = `store-${randomBytes(6).toString("hex")}`;
      await tx.merchant.create({
        data: { id: merchantId, ownerId: actor.userId, name: storeName, slug },
      });
      await tx.merchantMember.create({ data: { merchantId, userId: actor.userId, role: "OWNER" } });
      await tx.$executeRaw`SELECT set_config('app.merchant_id', ${merchantId}, true)`;
      await tx.merchantSettings.create({ data: { merchantId } });
      await tx.creditWallet.create({ data: { merchantId } });
      await tx.reportSchedule.create({
        data: {
          merchantId,
          enabled: false,
          deliveryEnabled: false,
          // Placeholder until the Store Owner configures reports (FR-08); schedule stays disabled.
          localTime: new Date("1970-01-01T20:00:00Z"),
          maxSendsPerRun: 5,
        },
      });
      await audit(tx, {
        merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: "store.onboard",
        resourceType: "merchant",
        resourceId: merchantId,
        outcome: "SUCCESS",
      });
      return { store: { id: merchantId, name: storeName }, created: true };
    });
  }
}
