import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Request } from "express";

export type StoreRole = "OWNER" | "STAFF";
export type PlatformRoleName = "PLATFORM_OWNER" | "PLATFORM_STAFF";

interface ActorBase {
  userId: string;
  email: string;
  sessionVersion: string;
}

/**
 * The authenticated caller, resolved from the database on every request (never from the cookie alone).
 * - none: signed in, no store and no platform role yet (may onboard a store)
 * - store: active membership of an ACTIVE store; merchantId is the only tenant this request may use
 * - platform: active platform role
 * - blocked: has a membership whose store is not ACTIVE; may only read its session and log out
 */
export type Actor =
  | (ActorBase & { kind: "none" })
  | (ActorBase & { kind: "blocked" })
  | (ActorBase & {
      kind: "store";
      merchantId: string;
      memberId: string;
      role: StoreRole;
      storeName: string;
    })
  | (ActorBase & { kind: "platform"; platformRoleId: string; role: PlatformRoleName });

export type StoreActor = Extract<Actor, { kind: "store" }>;
export type PlatformActor = Extract<Actor, { kind: "platform" }>;

export type AuthedRequest = Request & { actor?: Actor };

export const ACCESS_KEY = "aba:access";
export type Access =
  | { type: "public" }
  | { type: "authenticated" }
  | { type: "store"; roles: StoreRole[] }
  | { type: "platform"; roles: PlatformRoleName[] };

/** No session needed (login, register, health, webhooks). */
export const Public = () => SetMetadata(ACCESS_KEY, { type: "public" } satisfies Access);
/** Any signed-in account, whatever its scope (session, logout, onboarding). */
export const Authenticated = () =>
  SetMetadata(ACCESS_KEY, { type: "authenticated" } satisfies Access);
/** Active member of an active store with one of the roles. */
export const StoreRoles = (...roles: StoreRole[]) =>
  SetMetadata(ACCESS_KEY, { type: "store", roles } satisfies Access);
/** Active platform role holder with one of the roles. */
export const PlatformRoles = (...roles: PlatformRoleName[]) =>
  SetMetadata(ACCESS_KEY, { type: "platform", roles } satisfies Access);

/** Skips the Origin check for server-to-server callers that are verified otherwise (e.g. signed webhooks). */
export const SKIP_ORIGIN_KEY = "aba:skip-origin";
export const SkipOriginCheck = () => SetMetadata(SKIP_ORIGIN_KEY, true);

export const CurrentActor = createParamDecorator((_data: unknown, ctx: ExecutionContext): Actor => {
  const actor = ctx.switchToHttp().getRequest<AuthedRequest>().actor;
  if (!actor) throw new Error("CurrentActor used on a route without authentication");
  return actor;
});
