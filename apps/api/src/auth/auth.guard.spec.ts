import { ForbiddenException, UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { Reflector } from "@nestjs/core";
import type { Env } from "../config/env.js";
import { ACCESS_KEY, type Access, type Actor, SKIP_ORIGIN_KEY } from "./actor.js";
import { AuthGuard } from "./auth.guard.js";
import type { AuthService } from "./auth.service.js";
import { csrfToken } from "./session-token.js";

const SECRET = "k".repeat(48);
const ORIGIN = "https://app.example";
const claims = {
  userId: "00000000-0000-4000-8000-000000000001",
  sessionVersion: "3",
  expiresAt: 9e9,
};
const base = { userId: claims.userId, email: "a@example.test", sessionVersion: "3" };
const staff: Actor = {
  ...base,
  kind: "store",
  merchantId: "m",
  memberId: "mm",
  role: "STAFF",
  storeName: "S",
};
const owner: Actor = { ...staff, role: "OWNER" };
const platformStaff: Actor = {
  ...base,
  kind: "platform",
  platformRoleId: "p",
  role: "PLATFORM_STAFF",
};
const none: Actor = { ...base, kind: "none" };

function guard(access: Access | undefined, actor: Actor | null, skipOrigin = false) {
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === ACCESS_KEY ? access : key === SKIP_ORIGIN_KEY ? skipOrigin : undefined,
  } as unknown as Reflector;
  const auth = {
    readSessionCookie: () => (actor ? claims : null),
    loadActor: () => Promise.resolve(actor),
  } as unknown as AuthService;
  const config = {
    get: (k: keyof Env) => (k === "WEB_ORIGIN" ? ORIGIN : SECRET),
  } as unknown as ConfigService<Env, true>;
  return new AuthGuard(reflector, auth, config);
}

function ctx(method: string, headers: Record<string, string> = {}): ExecutionContext {
  const req = { method, headers };
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

const csrf = csrfToken(claims, SECRET);
const post = (extra: Record<string, string> = {}) =>
  ctx("POST", { origin: ORIGIN, "x-csrf-token": csrf, ...extra });

describe("AuthGuard", () => {
  it("denies routes without an access decorator", async () => {
    await expect(guard(undefined, owner).canActivate(ctx("GET"))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("allows public GETs and requires the web origin for public POSTs", async () => {
    await expect(guard({ type: "public" }, null).canActivate(ctx("GET"))).resolves.toBe(true);
    await expect(guard({ type: "public" }, null).canActivate(ctx("POST"))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      guard({ type: "public" }, null).canActivate(ctx("POST", { origin: ORIGIN })),
    ).resolves.toBe(true);
    await expect(guard({ type: "public" }, null, true).canActivate(ctx("POST"))).resolves.toBe(
      true,
    );
  });

  it("requires a session and, for writes, the session-bound CSRF token", async () => {
    await expect(
      guard({ type: "authenticated" }, null).canActivate(ctx("GET")),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guard({ type: "authenticated" }, none).canActivate(ctx("POST", { origin: ORIGIN })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard({ type: "authenticated" }, none).canActivate(post({ "x-csrf-token": "x" })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard({ type: "authenticated" }, none).canActivate(post())).resolves.toBe(true);
  });

  const matrix: [string, Access, Actor, boolean][] = [
    ["owner on owner-only store route", { type: "store", roles: ["OWNER"] }, owner, true],
    ["staff on owner-only store route", { type: "store", roles: ["OWNER"] }, staff, false],
    ["staff on shared store route", { type: "store", roles: ["OWNER", "STAFF"] }, staff, true],
    [
      "platform staff on store route",
      { type: "store", roles: ["OWNER", "STAFF"] },
      platformStaff,
      false,
    ],
    [
      "store owner on platform route",
      { type: "platform", roles: ["PLATFORM_OWNER", "PLATFORM_STAFF"] },
      owner,
      false,
    ],
    [
      "platform staff on platform-owner route",
      { type: "platform", roles: ["PLATFORM_OWNER"] },
      platformStaff,
      false,
    ],
    [
      "platform staff on shared platform route",
      { type: "platform", roles: ["PLATFORM_OWNER", "PLATFORM_STAFF"] },
      platformStaff,
      true,
    ],
    [
      "account without store on store route",
      { type: "store", roles: ["OWNER", "STAFF"] },
      none,
      false,
    ],
  ];
  it.each(matrix)("%s → allowed=%s", async (_name, access, actor, allowed) => {
    const result = guard(access, actor).canActivate(ctx("GET"));
    if (allowed) await expect(result).resolves.toBe(true);
    else await expect(result).rejects.toBeInstanceOf(ForbiddenException);
  });
});
