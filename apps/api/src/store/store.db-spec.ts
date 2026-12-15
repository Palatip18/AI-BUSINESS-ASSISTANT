/** TASK 005 integration tests: real Nest app + PostgreSQL test database (runtime role). */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  as,
  login,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startApp();
});
afterAll(async () => {
  await ctx.close();
});

const settings = {
  storeName: "ร้านตั้งค่า",
  holdMinutes: 45,
  salesPolicy: "เปลี่ยนสินค้าได้ภายใน 7 วัน",
  paymentPolicy: "โอนภายใน 45 นาที",
  shippingPolicy: "ส่งทุกวันจันทร์-ศุกร์",
  shippingFeeMinor: 5000,
  freeShippingMinSubtotalMinor: 100000,
  bankInstruction: "บัญชีจำลอง 000-0-00000-0",
};

async function inviteAndJoin(owner: Session, staffEmail: string) {
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  const staff = await register(ctx, staffEmail);
  await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
  return { staff: await login(ctx, staffEmail), token: invite.body.token as string };
}

describe("store settings", () => {
  it("owner saves settings; staff can read but not change them; invalid combinations are rejected", async () => {
    const { session: owner } = await ownerWithStore(ctx, uniqueEmail("set-owner"), "ร้านเดิม");
    const saved = await as(ctx, owner).put("/store/settings", settings).expect(200);
    expect(saved.body).toMatchObject({ ...settings, aiEnabled: false });
    expect((await as(ctx, owner).get("/auth/session")).body.store.name).toBe("ร้านตั้งค่า");

    const { staff } = await inviteAndJoin(owner, uniqueEmail("set-staff"));
    expect((await as(ctx, staff).get("/store/settings").expect(200)).body.shippingFeeMinor).toBe(
      5000,
    );
    await as(ctx, staff).put("/store/settings", settings).expect(403);

    await as(ctx, owner)
      .put("/store/settings", { ...settings, shippingFeeMinor: null })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, holdMinutes: 200 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, shippingFeeMinor: 10.5 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, merchantId: "x" })
      .expect(400);
    const free = await as(ctx, owner)
      .put("/store/settings", {
        ...settings,
        shippingFeeMinor: 0,
        freeShippingMinSubtotalMinor: null,
      })
      .expect(200);
    expect(free.body).toMatchObject({ shippingFeeMinor: 0, freeShippingMinSubtotalMinor: null });
  });
});

describe("staff invitations", () => {
  it("binds the invitation to the invited email, single use, and gives only staff permissions", async () => {
    const { session: owner, storeId } = await ownerWithStore(
      ctx,
      uniqueEmail("inv-owner"),
      "ร้านเชิญ",
    );
    const staffEmail = uniqueEmail("inv-staff");
    const invite = await as(ctx, owner)
      .post("/store/invitations", { email: staffEmail.toUpperCase() })
      .expect(201);
    expect(invite.body.token).toEqual(expect.any(String));
    const stored = await ctx.owner.query("SELECT token_hash FROM merchant_invites WHERE id = $1", [
      invite.body.id,
    ]);
    expect(Buffer.from(stored.rows[0].token_hash).toString("base64url")).not.toBe(
      invite.body.token,
    );

    await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(409);

    const stranger = await register(ctx, uniqueEmail("stranger"));
    await as(ctx, stranger).post("/invitations/accept", { token: invite.body.token }).expect(403);

    const staff = await register(ctx, staffEmail);
    const joined = await as(ctx, staff)
      .post("/invitations/accept", { token: invite.body.token })
      .expect(201);
    expect(joined.body.store.id).toBe(storeId);
    await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(410);

    const session = await as(ctx, staff).get("/auth/session").expect(200);
    expect(session.body).toMatchObject({ scope: "store", store: { id: storeId, role: "STAFF" } });
    await as(ctx, staff).get("/store/members").expect(403);
    await as(ctx, staff)
      .post("/store/invitations", { email: uniqueEmail("x") })
      .expect(403);
    await as(ctx, staff).get("/store/audit").expect(403);
  });

  it("accepts a token only once under concurrent requests", async () => {
    const { session: owner } = await ownerWithStore(ctx, uniqueEmail("race-owner"), "ร้านแข่ง");
    const staffEmail = uniqueEmail("race-staff");
    const invite = await as(ctx, owner)
      .post("/store/invitations", { email: staffEmail })
      .expect(201);
    const staff = await register(ctx, staffEmail);
    const results = await Promise.all(
      [1, 2, 3].map(() => as(ctx, staff).post("/invitations/accept", { token: invite.body.token })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const rows = await ctx.owner.query(
      "SELECT count(*)::int AS n FROM merchant_members WHERE user_id = $1",
      [staff.userId],
    );
    expect(rows.rows[0].n).toBe(1);
  });

  it("revoked invitations and expired invitations cannot be accepted", async () => {
    const { session: owner } = await ownerWithStore(ctx, uniqueEmail("exp-owner"), "ร้านหมดอายุ");
    const a = uniqueEmail("exp-a");
    const b = uniqueEmail("exp-b");
    const invA = await as(ctx, owner).post("/store/invitations", { email: a }).expect(201);
    await as(ctx, owner).post(`/store/invitations/${invA.body.id}/revoke`).expect(204);
    const sa = await register(ctx, a);
    await as(ctx, sa).post("/invitations/accept", { token: invA.body.token }).expect(410);

    const invB = await as(ctx, owner).post("/store/invitations", { email: b }).expect(201);
    await ctx.owner.query(
      "UPDATE merchant_invites SET expires_at = now() - interval '1 second' WHERE id = $1",
      [invB.body.id],
    );
    const sb = await register(ctx, b);
    await as(ctx, sb).post("/invitations/accept", { token: invB.body.token }).expect(410);
  });
});

describe("revocation and rejoin (Owner decisions 2-5)", () => {
  it("revoked staff lose access on the next request, keep history, and can rejoin only the original store", async () => {
    const { session: owner, storeId } = await ownerWithStore(
      ctx,
      uniqueEmail("rev-owner"),
      "ร้านถอน",
    );
    const staffEmail = uniqueEmail("rev-staff");
    const { staff } = await inviteAndJoin(owner, staffEmail);
    const members = await as(ctx, owner).get("/store/members").expect(200);
    const staffMember = members.body.find((m: { email: string }) => m.email === staffEmail);

    await as(ctx, owner).post(`/store/members/${staffMember.id}/revoke`).expect(204);
    await as(ctx, staff).get("/store/settings").expect(401);
    const relogged = await login(ctx, staffEmail);
    expect((await as(ctx, relogged).get("/auth/session")).body.scope).toBe("none");
    await as(ctx, relogged).get("/store/settings").expect(403);
    await as(ctx, relogged).post("/onboarding", { storeName: "ร้านใหม่" }).expect(403);
    await as(ctx, owner).post(`/store/members/${staffMember.id}/revoke`).expect(204);

    // Another store cannot take this account (no transfer).
    const { session: otherOwner } = await ownerWithStore(ctx, uniqueEmail("other-owner"), "ร้านอื่น");
    const other = await as(ctx, otherOwner)
      .post("/store/invitations", { email: staffEmail })
      .expect(201);
    await as(ctx, relogged).post("/invitations/accept", { token: other.body.token }).expect(403);

    // The original store can invite them back.
    const again = await as(ctx, owner)
      .post("/store/invitations", { email: staffEmail })
      .expect(201);
    await as(ctx, relogged).post("/invitations/accept", { token: again.body.token }).expect(201);
    expect((await as(ctx, relogged).get("/auth/session")).body.store.id).toBe(storeId);
    const history = await as(ctx, owner).get("/store/members").expect(200);
    expect(history.body.filter((m: { email: string }) => m.email === staffEmail)).toHaveLength(2);

    const owners = history.body.filter((m: { role: string }) => m.role === "OWNER");
    await as(ctx, owner).post(`/store/members/${owners[0].id}/revoke`).expect(403);
  });

  it("an owner cannot act on another store's members, invitations or audit", async () => {
    const { session: ownerA } = await ownerWithStore(ctx, uniqueEmail("iso-a"), "A");
    const { session: ownerB } = await ownerWithStore(ctx, uniqueEmail("iso-b"), "B");
    const { staff } = await inviteAndJoin(ownerA, uniqueEmail("iso-staff"));
    const membersA = await as(ctx, ownerA).get("/store/members").expect(200);
    const staffA = membersA.body.find((m: { role: string }) => m.role === "STAFF");
    const inviteA = await as(ctx, ownerA)
      .post("/store/invitations", { email: uniqueEmail("iso-pending") })
      .expect(201);

    await as(ctx, ownerB).post(`/store/members/${staffA.id}/revoke`).expect(404);
    await as(ctx, ownerB).post(`/store/invitations/${inviteA.body.id}/revoke`).expect(404);
    const auditB = await as(ctx, ownerB).get("/store/audit").expect(200);
    expect(auditB.body.every((e: { resourceId: string }) => e.resourceId !== staffA.id)).toBe(true);
    expect((await as(ctx, ownerB).get("/store/members")).body).toHaveLength(1);
    await as(ctx, staff).get("/store/settings").expect(200);
  });

  it("records a store audit trail visible to the owner only", async () => {
    const { session: owner } = await ownerWithStore(ctx, uniqueEmail("aud-owner"), "ร้านออดิท");
    await inviteAndJoin(owner, uniqueEmail("aud-staff"));
    const audit = await as(ctx, owner).get("/store/audit?limit=10").expect(200);
    expect(audit.body.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(["store.onboard", "store.staff_invite", "store.staff_join"]),
    );
    expect(JSON.stringify(audit.body)).not.toMatch(/token|password|@example/);
  });
});

describe("platform administration (separate from stores)", () => {
  async function platformOwner(): Promise<Session> {
    const email = uniqueEmail("plat-owner");
    const s = await register(ctx, email);
    await ctx.owner.query(
      "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
    );
    await ctx.owner.query(
      "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
      [s.userId],
    );
    return s;
  }

  it("platform owner sees the store directory, invites and revokes staff, and reads platform audit", async () => {
    const po = await platformOwner();
    const { session: storeOwner } = await ownerWithStore(
      ctx,
      uniqueEmail("dir-owner"),
      "ร้านในไดเรกทอรี",
    );
    const dir = await as(ctx, po).get("/platform/stores?limit=100").expect(200);
    const entry = dir.body.find((s: { name: string }) => s.name === "ร้านในไดเรกทอรี");
    expect(Object.keys(entry).sort()).toEqual([
      "createdAt",
      "id",
      "name",
      "ownerAccountStatus",
      "slug",
      "status",
    ]);

    const staffEmail = uniqueEmail("plat-staff");
    const invite = await as(ctx, po)
      .post("/platform/invitations", { email: staffEmail })
      .expect(201);
    const ps = await register(ctx, staffEmail);
    await as(ctx, ps)
      .post("/platform-invitations/accept", { token: invite.body.token })
      .expect(201);
    expect((await as(ctx, ps).get("/auth/session")).body).toMatchObject({
      scope: "platform",
      platformRole: "PLATFORM_STAFF",
    });
    await as(ctx, ps).get("/platform/stores").expect(200);
    await as(ctx, ps).get("/platform/staff").expect(403);
    await as(ctx, ps).get("/platform/audit").expect(403);
    await as(ctx, ps)
      .post("/platform/invitations", { email: uniqueEmail("x") })
      .expect(403);

    // Platform and store scopes stay separate in both directions.
    await as(ctx, ps).get("/store/settings").expect(403);
    await as(ctx, po).get("/store/members").expect(403);
    await as(ctx, storeOwner).get("/platform/stores").expect(403);
    await as(ctx, ps).post("/onboarding", { storeName: "x" }).expect(403);

    const staffList = await as(ctx, po).get("/platform/staff").expect(200);
    const role = staffList.body.find((r: { email: string }) => r.email === staffEmail);
    await as(ctx, po).post(`/platform/staff/${role.id}/revoke`).expect(204);
    await as(ctx, ps).get("/platform/stores").expect(401);

    const audit = await as(ctx, po).get("/platform/audit?limit=100").expect(200);
    const actions = audit.body.map((e: { action: string }) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "platform.staff_invite",
        "platform.staff_join",
        "platform.staff_revoke",
      ]),
    );
    expect(actions).not.toContain("store.onboard");
  });

  it("a store member cannot accept a platform invitation", async () => {
    const po = await platformOwner();
    const email = uniqueEmail("dual");
    const { session } = await ownerWithStore(ctx, email, "ร้านคู่");
    const invite = await as(ctx, po).post("/platform/invitations", { email }).expect(201);
    await as(ctx, session)
      .post("/platform-invitations/accept", { token: invite.body.token })
      .expect(403);
  });
});
