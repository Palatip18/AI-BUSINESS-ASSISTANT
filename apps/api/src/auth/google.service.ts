import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as oidc from "openid-client";
import { audit } from "../common/audit.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { normalizeEmail } from "./auth.service.js";

export const GOOGLE_ISSUER = "https://accounts.google.com";

/** Values kept in a signed, HttpOnly, 10-minute cookie between redirect and callback. */
export interface OidcPending {
  state: string;
  nonce: string;
  verifier: string;
  /** "link" adds Google to the signed-in account; "login" signs in or registers. */
  mode: "login" | "link";
  linkUserId?: string;
  /** Session version at link start; the callback requires the same live session. */
  linkSessionVersion?: string;
  expiresAt: number;
}

export interface GoogleIdentity {
  issuer: string;
  subject: string;
  email?: string;
  emailVerified: boolean;
}

export type GoogleOutcome =
  | { ok: true; user: { id: string; sessionVersion: bigint } }
  | { ok: false; error: "account_exists" | "not_allowed" | "google_failed" };

@Injectable()
export class GoogleService {
  private configuration?: Promise<oidc.Configuration>;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {}

  get enabled(): boolean {
    return Boolean(this.config.get("GOOGLE_CLIENT_ID", { infer: true }));
  }

  get redirectUri(): string {
    return `${this.config.get("WEB_ORIGIN", { infer: true })}/api/auth/google/callback`;
  }

  private discover(): Promise<oidc.Configuration> {
    this.configuration ??= oidc
      .discovery(
        new URL(GOOGLE_ISSUER),
        this.config.get("GOOGLE_CLIENT_ID", { infer: true }) ?? "",
        this.config.get("GOOGLE_CLIENT_SECRET", { infer: true }) ?? "",
      )
      .catch((e: unknown) => {
        this.configuration = undefined; // retry discovery next time
        throw e;
      });
    return this.configuration;
  }

  /** Builds the Google authorization URL with PKCE (S256), state and nonce; minimal scopes. */
  async start(
    mode: OidcPending["mode"],
    link?: { userId: string; sessionVersion: string },
  ): Promise<{ url: string; pending: OidcPending }> {
    const config = await this.discover();
    const verifier = oidc.randomPKCECodeVerifier();
    const pending: OidcPending = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier,
      mode,
      ...(link ? { linkUserId: link.userId, linkSessionVersion: link.sessionVersion } : {}),
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.redirectUri,
      scope: "openid email",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state: pending.state,
      nonce: pending.nonce,
    });
    return { url: url.href, pending };
  }

  /**
   * Exchanges the code and validates the ID token (signature, issuer, audience, expiry, nonce) through
   * openid-client, then returns the stable identity. Throws on any protocol failure.
   */
  async exchange(callbackUrl: URL, pending: OidcPending): Promise<GoogleIdentity> {
    const config = await this.discover();
    const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims) throw new Error("missing id token");
    return {
      issuer: claims.iss,
      subject: claims.sub,
      ...(typeof claims.email === "string" ? { email: claims.email } : {}),
      emailVerified: claims.email_verified === true,
    };
  }

  /**
   * Maps a verified Google identity to a local account (FR-01.05):
   * - known issuer/subject → that account;
   * - link mode → attach to the signed-in account (if not linked elsewhere);
   * - unknown → create a new account only when the verified email is not already registered.
   *   A matching email is never linked automatically.
   * Google sign-in never creates memberships or roles.
   */
  async resolve(identity: GoogleIdentity, pending: OidcPending): Promise<GoogleOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.providerIdentity.findUnique({
        where: { issuer_subject: { issuer: identity.issuer, subject: identity.subject } },
        select: { user: { select: { id: true, status: true, sessionVersion: true } } },
      });

      if (pending.mode === "link") {
        if (!pending.linkUserId) return { ok: false, error: "not_allowed" };
        if (existing && existing.user.id !== pending.linkUserId)
          return { ok: false, error: "not_allowed" };
        const user = await tx.userAccount.findUnique({
          where: { id: pending.linkUserId },
          select: { id: true, status: true, sessionVersion: true },
        });
        if (!user || user.status !== "ACTIVE") return { ok: false, error: "not_allowed" };
        if (!existing) {
          await tx.providerIdentity.create({
            data: { userId: user.id, issuer: identity.issuer, subject: identity.subject },
          });
          await audit(tx, {
            actorUserId: user.id,
            actorScope: "ACCOUNT",
            action: "account.link_google",
            resourceType: "user_account",
            resourceId: user.id,
            outcome: "SUCCESS",
          });
        }
        return { ok: true, user };
      }

      if (existing) {
        if (existing.user.status !== "ACTIVE") return { ok: false, error: "not_allowed" };
        return { ok: true, user: existing.user };
      }
      if (!identity.email || !identity.emailVerified) return { ok: false, error: "google_failed" };
      const email = normalizeEmail(identity.email);
      if (await tx.userAccount.findUnique({ where: { email }, select: { id: true } })) {
        return { ok: false, error: "account_exists" };
      }
      try {
        const user = await tx.userAccount.create({
          data: { email },
          select: { id: true, sessionVersion: true },
        });
        await tx.providerIdentity.create({
          data: { userId: user.id, issuer: identity.issuer, subject: identity.subject },
        });
        await audit(tx, {
          actorUserId: user.id,
          actorScope: "ACCOUNT",
          action: "account.register",
          resourceType: "user_account",
          resourceId: user.id,
          outcome: "SUCCESS",
          metadata: { method: "google" },
        });
        return { ok: true, user };
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          return { ok: false, error: "account_exists" };
        }
        throw e;
      }
    });
  }
}
