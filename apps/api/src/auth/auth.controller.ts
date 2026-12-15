import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiTags } from "@nestjs/swagger";
import { SkipThrottle, ThrottlerGuard } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { ZodBody } from "../common/zod-body.js";
import type { Env } from "../config/env.js";
import { type Actor, Authenticated, CurrentActor, Public } from "./actor.js";
import { AuthService, type SessionView } from "./auth.service.js";
import { GoogleService, type OidcPending } from "./google.service.js";
import { signValue, verifyValue } from "./session-token.js";
import { Track } from "../metrics/track.js";

const credentials = z
  .object({
    email: z.email().max(254),
    password: z.string().min(12).max(128),
  })
  .strict();
type Credentials = z.infer<typeof credentials>;

const loginBody = z.object({ email: z.string().max(254), password: z.string().max(128) }).strict();
type LoginBody = z.infer<typeof loginBody>;

const onboardingBody = z.object({ storeName: z.string().trim().min(1).max(80) }).strict();
type OnboardingBody = z.infer<typeof onboardingBody>;

const pendingSchema = z
  .object({
    state: z.string().min(1),
    nonce: z.string().min(1),
    verifier: z.string().min(1),
    mode: z.enum(["login", "link"]),
    linkUserId: z.uuid().optional(),
    linkSessionVersion: z
      .string()
      .regex(/^\d{1,19}$/)
      .optional(),
    expiresAt: z.number(),
  })
  .strict();

function parsePending(raw: string | null): OidcPending | null {
  if (!raw) return null;
  const parsed = pendingSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

@ApiTags("auth")
@Controller()
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private async signedIn(
    res: Response,
    user: { id: string; sessionVersion: bigint },
  ): Promise<SessionView> {
    const claims = this.auth.setSession(res, user);
    const actor = await this.auth.loadActor(claims);
    if (!actor) throw new Error("new session did not resolve");
    return this.auth.sessionView(actor);
  }

  @Public()
  @Track("AUTH_REGISTER")
  @Post("auth/register")
  async register(
    @Body(new ZodBody(credentials)) body: Credentials,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    return this.signedIn(res, await this.auth.register(body.email, body.password));
  }

  @Public()
  @Track("AUTH_LOGIN")
  @Post("auth/login")
  @HttpCode(200)
  async login(
    @Body(new ZodBody(loginBody)) body: LoginBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    return this.signedIn(res, await this.auth.login(body.email, body.password));
  }

  @SkipThrottle({ auth: true })
  @Authenticated()
  @Post("auth/logout")
  @HttpCode(204)
  async logout(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(actor);
    this.auth.clearSession(res);
    res.clearCookie(this.oidcCookie, this.auth.cookieOptions());
  }

  @SkipThrottle({ auth: true })
  @Authenticated()
  @Get("auth/session")
  session(@CurrentActor() actor: Actor): SessionView {
    return this.auth.sessionView(actor);
  }

  @SkipThrottle({ auth: true })
  @Public()
  @Get("auth/providers")
  providers(): { google: boolean } {
    return { google: this.google.enabled };
  }

  /** Starts Google sign-in, or linking when `mode=link` and the caller is signed in. */
  @Public()
  @Get("auth/google/start")
  async googleStart(
    @Query("mode") mode: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!this.google.enabled) throw new NotFoundException("Google sign-in is not configured");
    let link: { userId: string; sessionVersion: string } | undefined;
    if (mode === "link") {
      const claims = this.auth.readSessionCookie(req);
      const actor = claims ? await this.auth.loadActor(claims) : null;
      if (!actor) {
        res.redirect(303, `${this.webOrigin}/login?error=not_allowed`);
        return;
      }
      link = { userId: actor.userId, sessionVersion: actor.sessionVersion };
    }
    const { url, pending } = await this.google.start(mode === "link" ? "link" : "login", link);
    res.cookie(
      this.oidcCookie,
      signValue(JSON.stringify(pending), this.secret),
      this.auth.cookieOptions(600_000),
    );
    res.redirect(303, url);
  }

  @Public()
  @Get("auth/google/callback")
  async googleCallback(@Req() req: Request, @Res() res: Response): Promise<void> {
    const fail = (error: string) => res.redirect(303, `${this.webOrigin}/login?error=${error}`);
    const cookies = req.cookies as Record<string, string> | undefined;
    res.clearCookie(this.oidcCookie, this.auth.cookieOptions());
    try {
      const pending = parsePending(verifyValue(cookies?.[this.oidcCookie], this.secret));
      if (!this.google.enabled || !pending || pending.expiresAt < Date.now() / 1000) {
        fail("google_failed");
        return;
      }
      if (pending.mode === "link") {
        // Linking requires the same signed-in session that started it (not one left behind after logout).
        const claims = this.auth.readSessionCookie(req);
        const actor = claims ? await this.auth.loadActor(claims) : null;
        if (
          !actor ||
          actor.userId !== pending.linkUserId ||
          actor.sessionVersion !== pending.linkSessionVersion
        ) {
          fail("not_allowed");
          return;
        }
      }
      // Validate against the registered redirect URI plus the query Google returned.
      const callbackUrl = new URL(this.google.redirectUri);
      callbackUrl.search = new URL(req.originalUrl, "http://placeholder").search;
      const identity = await this.google.exchange(callbackUrl, pending);
      const outcome = await this.google.resolve(identity, pending);
      if (!outcome.ok) {
        fail(outcome.error);
        return;
      }
      if (pending.mode === "login") this.auth.setSession(res, outcome.user);
      res.redirect(303, `${this.webOrigin}/${pending.mode === "link" ? "?linked=google" : ""}`);
    } catch {
      fail("google_failed");
    }
  }

  @SkipThrottle({ auth: true })
  @Authenticated()
  @Track("STORE_ONBOARD")
  @Post("onboarding")
  async onboarding(
    @CurrentActor() actor: Actor,
    @Body(new ZodBody(onboardingBody)) body: OnboardingBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ store: { id: string; name: string } }> {
    const result = await this.auth.onboard(actor, body.storeName);
    res.status(result.created ? 201 : 200);
    return { store: result.store };
  }

  /** `__Host-` prefix (secure cookies only) prevents sibling subdomains from planting or clearing it. */
  private get oidcCookie(): string {
    return this.config.get("COOKIE_SECURE", { infer: true }) ? "__Host-aba_oidc" : "aba_oidc";
  }

  private get secret(): string {
    return this.config.get("SESSION_SECRET", { infer: true });
  }

  private get webOrigin(): string {
    return this.config.get("WEB_ORIGIN", { infer: true });
  }
}
