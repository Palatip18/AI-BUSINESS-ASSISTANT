/**
 * FR-01.08 integration test (real API + PostgreSQL test DB): route matrix for every /platform/* and
 * /platform/billing/* route across Platform Owner, Platform Staff, store users and unauthenticated callers.
 * Platform Staff get support-only metadata without internal costs, store business records or PII, and are
 * denied owner-only actions. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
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
let storeOwnerStaff: Session;
let storeId: string;
let platformOwner: Session;
let platformStaff: Session;

let ownerEmail: string;
let customerName: string;
let customerPhone: string;
let customerAddress: string;
let productName: string;

const fakeId = randomUUID();
const from = new Date(Date.now() - 86_400_000).toISOString();
const to = new Date(Date.now() + 86_400_000).toISOString();
const rateModel = `matrix-${Date.now().toString(36)}`;
const inviteEmail = uniqueEmail("matrix-invite");

type Method = "get" | "post";
interface Route {
  method: Method;
  path: string;
  body?: object;
  /** True when Platform Staff are allowed (support-only metadata routes). */
  staffAllowed: boolean;
  /** Expected status when called by the Platform Owner with an authorized request. */
  ownerStatus: number;
}

const routes: Route[] = [
  { method: "get", path: "/platform/stores", staffAllowed: true, ownerStatus: 200 },
  { method: "get", path: "/platform/dashboard", staffAllowed: true, ownerStatus: 200 },
  { method: "get", path: "/platform/staff", staffAllowed: false, ownerStatus: 200 },
  {
    method: "post",
    path: `/platform/staff/${fakeId}/revoke`,
    staffAllowed: false,
    ownerStatus: 404,
  },
  { method: "get", path: "/platform/invitations", staffAllowed: false, ownerStatus: 200 },
  {
    method: "post",
    path: "/platform/invitations",
    body: { email: inviteEmail },
    staffAllowed: false,
    ownerStatus: 201,
  },
  {
    method: "post",
    path: `/platform/invitations/${fakeId}/revoke`,
    staffAllowed: false,
    ownerStatus: 404,
  },
  { method: "get", path: "/platform/audit", staffAllowed: false, ownerStatus: 200 },
  { method: "get", path: "/platform/billing/topups", staffAllowed: false, ownerStatus: 200 },
  {
    method: "post",
    path: `/platform/billing/topups/${fakeId}/review`,
    body: { approve: true },
    staffAllowed: false,
    ownerStatus: 404,
  },
  {
    method: "post",
    path: "/platform/billing/rates",
    body: {
      provider: "matrix-test",
      model: rateModel,
      category: "LLM_INPUT_TOKENS",
      unit: "token",
      unitsPerPrice: 1000,
      priceMinor: 1,
      effectiveFrom: new Date(Date.now() - 1000).toISOString(),
    },
    staffAllowed: false,
    ownerStatus: 201,
  },
  {
    method: "get",
    path: `/platform/billing/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    staffAllowed: false,
    ownerStatus: 200,
  },
];

function call(r: Route, s: Session | null) {
  if (s) {
    return r.method === "get"
      ? as(ctx, s).get(r.path)
      : as(ctx, s).post(r.path, r.body);
  }
  const req = ctx.http()[r.method](r.path).set("Origin", ORIGIN);
  return r.body ? req.send(r.body) : req;
}

beforeAll(async () => {
  ctx = await startApp();
  const owned = await ownerWithStore(ctx, uniqueEmail("matrix-owner"), "ร้านเมทริกซ์");
  owner = owned.session;
  storeId = owned.storeId;
  ownerEmail = owner.email;

  const staffEmail = uniqueEmail("matrix-store-staff");
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  storeOwnerStaff = await register(ctx, staffEmail);
  await as(ctx, storeOwnerStaff)
    .post("/invitations/accept", { token: invite.body.token })
    .expect(201);

  platformOwner = await register(ctx, uniqueEmail("matrix-po"));
  platformStaff = await register(ctx, uniqueEmail("matrix-ps"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER'), ($2, 'PLATFORM_STAFF')",
    [platformOwner.userId, platformStaff.userId],
  );

  const token = randomBytes(4).toString("hex");
  customerName = `Matrix-PII-Customer-${token}`;
  customerPhone = `+66-91-555-${String(Date.now()).slice(-4)}`;
  customerAddress = `Matrix-PII-Address-${token} 99/1`;
  await as(ctx, owner)
    .post("/customers", {
      displayName: customerName,
      phone: customerPhone,
      address: customerAddress,
    })
    .expect(201);

  productName = `Matrix-PII-Product-${token}`;
  await as(ctx, owner)
    .post("/catalog/products", {
      name: productName,
      category: "ทดสอบ",
      description: null,
      salesUnit: "ชิ้น",
      variants: [
        { sku: `MAT-${token.toUpperCase()}`, label: "มาตรฐาน", priceMinor: 1000, initialStock: 3 },
      ],
    })
    .expect(201);

  // A pending transfer top-up so the owner-only review queue has data.
  await as(ctx, owner)
    .post("/wallet/topups", {
      mode: "SIMULATED_TRANSFER",
      amountMinor: 500,
      idempotencyKey: randomUUID(),
    })
    .expect(201);

  // Internal cost evidence for Platform Owner-only dashboard costs.
  await ctx.owner.query("BEGIN");
  await ctx.owner.query("SELECT set_config('app.platform_costs', 'on', true)");
  await ctx.owner.query(
    `INSERT INTO platform_cost_observations
       (source_type, source_ref, category, granularity, period_start_at, period_end_at, value_status, evidence_mode)
     VALUES ('UNAVAILABLE', $1, 'AI', 'PERIOD', now() - interval '1 day', now(), 'UNKNOWN', 'TEST')`,
    [`matrix-${randomUUID().slice(0, 8)}`],
  );
  await ctx.owner.query("COMMIT");
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-01.08 platform route access matrix", () => {
  it("rejects every /platform route without a session (401)", async () => {
    for (const r of routes) {
      const res = await call(r, null);
      expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({
        route: `${r.method} ${r.path}`,
        status: 401,
      });
    }
  });

  it("denies Store Owner and Store Staff on every /platform route (403)", async () => {
    for (const actor of [owner, storeOwnerStaff]) {
      for (const r of routes) {
        const res = await call(r, actor);
        expect({ route: `${r.method} ${r.path}`, status: res.status }).toEqual({
          route: `${r.method} ${r.path}`,
          status: 403,
        });
      }
    }
  });

  it("allows Platform Staff only support metadata routes and Platform Owner all routes", async () => {
    for (const r of routes) {
      const staff = await call(r, platformStaff);
      expect({ route: `${r.method} ${r.path}`, role: "STAFF", status: staff.status }).toEqual({
        route: `${r.method} ${r.path}`,
        role: "STAFF",
        status: r.staffAllowed ? 200 : 403,
      });

      const ownerRes = await call(r, platformOwner);
      expect({ route: `${r.method} ${r.path}`, role: "OWNER", status: ownerRes.status }).toEqual({
        route: `${r.method} ${r.path}`,
        role: "OWNER",
        status: r.ownerStatus,
      });
    }
  });

  it("Platform Staff responses expose support metadata only: no costs, business records or PII", async () => {
    const forbidden = [
      ownerEmail,
      customerName,
      customerPhone,
      customerAddress,
      productName,
      // other store-user account email
      storeOwnerStaff.email,
    ];

    const stores = await as(ctx, platformStaff).get("/platform/stores").expect(200);
    const row = (stores.body as { id: string }[]).find((s) => s.id === storeId)!;
    expect(row).toBeDefined();
    expect(Object.keys(row).sort()).toEqual([
      "createdAt",
      "id",
      "name",
      "ownerAccountStatus",
      "slug",
      "status",
    ]);
    const storesJson = JSON.stringify(stores.body);
    for (const value of forbidden) expect(storesJson).not.toContain(value);

    const dash = await as(ctx, platformStaff).get("/platform/dashboard").expect(200);
    expect(dash.body.costs).toBeUndefined();
    expect(Object.keys(dash.body).sort()).toEqual([
      "health",
      "operations",
      "perStore",
      "stores",
      "window",
    ]);
    expect(dash.body.health).toHaveLength(9);
    expect(dash.body.stores.total).toBeGreaterThanOrEqual(1);
    const dashJson = JSON.stringify(dash.body);
    for (const value of forbidden) expect(dashJson).not.toContain(value);
    for (const costField of ['"costs"', '"currency"', '"amountMinor"', '"valueStatus"', '"evidenceMode"']) {
      expect(dashJson).not.toContain(costField);
    }

    // The Owner sees the same operational dashboard plus internal cost evidence, still without store PII.
    const ownerDash = await as(ctx, platformOwner).get("/platform/dashboard").expect(200);
    expect(ownerDash.body.costs).toBeDefined();
    expect(
      ownerDash.body.costs.groups.find(
        (g: { category: string; valueStatus: string }) =>
          g.category === "AI" && g.valueStatus === "UNKNOWN",
      ),
    ).toMatchObject({ amountMinor: null, evidenceMode: "TEST" });
    const ownerJson = JSON.stringify(ownerDash.body);
    for (const value of forbidden) expect(ownerJson).not.toContain(value);

    const topups = await as(ctx, platformOwner).get("/platform/billing/topups").expect(200);
    expect(
      (topups.body as { storeId: string }[]).some((t) => t.storeId === storeId),
    ).toBe(true);
    const topupsJson = JSON.stringify(topups.body);
    for (const value of forbidden) expect(topupsJson).not.toContain(value);
  });
});
