import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { Env } from "../config/env.js";
import { ACCESS_KEY, type Access, type AuthedRequest, SKIP_ORIGIN_KEY } from "./actor.js";
import { AuthService } from "./auth.service.js";
import { csrfMatches } from "./session-token.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Global guard, deny by default:
 * 1. a route without an access decorator is refused (forgetting authorization fails closed);
 * 2. state-changing requests must come from WEB_ORIGIN (login CSRF / cross-site requests);
 * 3. non-public routes need a valid session whose account, session version and role are re-read from
 *    the database now, so logout, revocation and disabling take effect on the next request;
 * 4. authenticated state-changing requests also need the session-bound CSRF token header.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, targets);
    if (!access) throw new ForbiddenException();

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const unsafe = !SAFE_METHODS.has(req.method);
    const skipOrigin = this.reflector.getAllAndOverride<boolean | undefined>(
      SKIP_ORIGIN_KEY,
      targets,
    );
    if (
      unsafe &&
      !skipOrigin &&
      req.headers.origin !== this.config.get("WEB_ORIGIN", { infer: true })
    ) {
      throw new ForbiddenException("origin not allowed");
    }
    if (access.type === "public") return true;

    const claims = this.auth.readSessionCookie(req);
    const actor = claims ? await this.auth.loadActor(claims) : null;
    if (!claims || !actor) throw new UnauthorizedException();

    if (unsafe) {
      const header = req.headers["x-csrf-token"];
      const token = typeof header === "string" ? header : undefined;
      if (!csrfMatches(token, claims, this.config.get("SESSION_SECRET", { infer: true }))) {
        throw new ForbiddenException("invalid csrf token");
      }
    }

    const allowed =
      access.type === "authenticated" ||
      (access.type === "store" && actor.kind === "store" && access.roles.includes(actor.role)) ||
      (access.type === "platform" &&
        actor.kind === "platform" &&
        access.roles.includes(actor.role));
    if (!allowed) throw new ForbiddenException();

    req.actor = actor;
    return true;
  }
}
