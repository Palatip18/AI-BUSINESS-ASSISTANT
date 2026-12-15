/**
 * TASK 013 security matrix for the endpoints added in TASK 010–012 (SEC-01/02/03, NFR access control):
 * every route needs a session (401), state-changing routes need the CSRF header and origin (403), and each
 * role sees only what it is allowed to (deny by default). Uses synthetic accounts only.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import {
  as,
  ORIGIN,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let owner: Session;
let staff: Session;
let platformStaff: Session;
let noStore: Session;
const id = randomUUID();

type Method = "get" | "post" | "put" | "delete";
interface Route {
  method: Method;
  path: string;
  body?: object;
  /** Who may call it (others must be denied). */
  allowed: ("OWNER" | "STAFF" | "PLATFORM")[];
}

const routes: Route[] = [
  { method: "get", path: "/store/knowledge", allowed: ["OWNER", "STAFF"] },
  {
    method: "post",
    path: "/store/knowledge",
    body: { kind: "FAQ", title: "x", body: "y" },
    allowed: ["OWNER"],
  },
  { method: "post", path: `/store/knowledge/${id}/approve`, allowed: ["OWNER"] },
  { method: "post", path: `/store/knowledge/${id}/archive`, allowed: ["OWNER"] },
  { method: "post", path: `/store/knowledge/${id}/reindex`, allowed: ["OWNER"] },
  {
    method: "post",
    path: "/store/knowledge/search",
    body: { query: "x" },
    allowed: ["OWNER", "STAFF"],
  },
  { method: "put", path: "/store/ai", body: { enabled: false }, allowed: ["OWNER"] },
  { method: "get", path: "/store/conversations", allowed: ["OWNER", "STAFF"] },
  {
    method: "post",
    path: `/store/conversations/${id}/takeover`,
    body: { takeover: true },
    allowed: ["OWNER", "STAFF"],
  },
  {
    method: "post",
    path: `/store/conversations/${id}/messages`,
    body: { text: "x" },
    allowed: ["OWNER", "STAFF"],
  },
  { method: "get", path: "/store/support-cases", allowed: ["OWNER", "STAFF"] },
  {
    method: "post",
    path: `/store/support-cases/${id}/resolve`,
    body: { note: "x" },
    allowed: ["OWNER", "STAFF"],
  },
  { method: "get", path: "/store/dashboard", allowed: ["OWNER", "STAFF"] },
  { method: "get", path: "/platform/dashboard", allowed: ["PLATFORM"] },
  { method: "get", path: "/store/reports", allowed: ["OWNER", "STAFF"] },
  { method: "get", path: "/store/reports/schedule", allowed: ["OWNER"] },
  {
    method: "put",
    path: "/store/reports/schedule",
    body: {
      enabled: false,
      deliveryEnabled: false,
      localTime: "20:00",
      timezone: "Asia/Bangkok",
      maxSendsPerRun: 5,
    },
    allowed: ["OWNER"],
  },
  { method: "delete", path: `/store/reports/recipients/${id}`, allowed: ["OWNER"] },
];

function call(r: Route, s: Session | null, opts: { csrf?: boolean; origin?: boolean } = {}) {
  let req = ctx.http()[r.method](r.path);
  if (s) req = req.set("Cookie", s.cookie);
  if (opts.origin !== false) req = req.set("Origin", ORIGIN);
  if (s && opts.csrf !== false) req = req.set("x-csrf-token", s.csrf);
  return r.body ? req.send(r.body) : req;
}

beforeAll(async () => {
  ctx = await startApp();
  const a = await ownerWithStore(ctx, uniqueEmail("sec-owner"), "ร้านทดสอบสิทธิ์");
  owner = a.session;
  const staffEmail = uniqueEmail("sec-staff");
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  staff = await register(ctx, staffEmail);
  await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
  platformStaff = await register(ctx, uniqueEmail("sec-ps"));
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_STAFF')",
    [platformStaff.userId],
  );
  noStore = await register(ctx, uniqueEmail("sec-none"));
});
afterAll(async () => {
  await ctx.close();
});

describe("access matrix for TASK 010–012 endpoints", () => {
  it("rejects every route without a session (401)", async () => {
    for (const r of routes) {
      const res = await call(r, null);
      expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({
        route: `${r.method} ${r.path}`,
        status: 401,
      });
    }
  });

  it("rejects state-changing routes without the CSRF header or from another origin (403)", async () => {
    for (const r of routes.filter((x) => x.method !== "get")) {
      const who = r.allowed.includes("OWNER") ? owner : staff;
      expect((await call(r, who, { csrf: false })).status).toBe(403);
      const http = ctx.http();
      const foreign = await http[r.method](r.path)
        .set("Cookie", who.cookie)
        .set("Origin", "https://evil.example")
        .set("x-csrf-token", who.csrf)
        .send(r.body ?? {});
      expect(foreign.status).toBe(403);
    }
  });

  it("denies every role not listed for a route (deny by default)", async () => {
    const actors: ["OWNER" | "STAFF" | "PLATFORM" | "NONE", Session][] = [
      ["OWNER", owner],
      ["STAFF", staff],
      ["PLATFORM", platformStaff],
      ["NONE", noStore],
    ];
    for (const r of routes) {
      for (const [role, s] of actors) {
        const res = await call(r, s);
        const label = `${role} ${r.method} ${r.path} → ${res.status}`;
        if (role !== "NONE" && r.allowed.includes(role)) {
          // Allowed roles pass authorization (404/409/400 for the synthetic id/body are fine; never 401/403).
          expect([label, [401, 403].includes(res.status)]).toEqual([label, false]);
        } else {
          expect([label, [401, 403].includes(res.status)]).toEqual([label, true]);
        }
      }
    }
  });
});
