/** FR-01.07: platform staff invitations are single-use, bound to the invited email and expiring. */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  as,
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

/** Promote a freshly registered account to the (sole) active Platform Owner, as the API cannot. */
async function platformOwner(): Promise<Session> {
  const email = uniqueEmail("pi-owner");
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

async function inviteAs(po: Session, email: string) {
  const res = await as(ctx, po).post("/platform/invitations", { email }).expect(201);
  return { id: res.body.id as string, token: res.body.token as string };
}

async function platformRolesFor(userId: string) {
  const res = await ctx.owner.query(
    "SELECT role, revoked_at FROM platform_roles WHERE user_id = $1",
    [userId],
  );
  return res.rows as Array<{ role: string; revoked_at: Date | null }>;
}

async function inviteById(id: string) {
  const res = await ctx.owner.query(
    "SELECT used_at, accepted_user_id, revoked_at, expires_at FROM platform_invites WHERE id = $1",
    [id],
  );
  return res.rows[0] as {
    used_at: Date | null;
    accepted_user_id: string | null;
    revoked_at: Date | null;
    expires_at: Date;
  };
}

describe("FR-01.07 platform staff invitations", () => {
  it("(a) an invitation is accepted exactly once by its intended account", async () => {
    const po = await platformOwner();
    const staffEmail = uniqueEmail("pi-accept");
    const invite = await inviteAs(po, staffEmail);
    const staff = await register(ctx, staffEmail);

    const joined = await as(ctx, staff)
      .post("/platform-invitations/accept", { token: invite.token })
      .expect(201);
    expect(joined.body).toEqual({ role: "PLATFORM_STAFF" });

    const session = await as(ctx, staff).get("/auth/session").expect(200);
    expect(session.body).toMatchObject({ scope: "platform", platformRole: "PLATFORM_STAFF" });

    const stored = await inviteById(invite.id);
    expect(stored.used_at).toBeInstanceOf(Date);
    expect(stored.accepted_user_id).toBe(staff.userId);
    expect(stored.revoked_at).toBeNull();
    expect(await platformRolesFor(staff.userId)).toEqual([
      { role: "PLATFORM_STAFF", revoked_at: null },
    ]);
  });

  it("(b) a second acceptance of the same invitation is rejected (4xx) and creates no second role", async () => {
    const po = await platformOwner();
    const staffEmail = uniqueEmail("pi-once");
    const invite = await inviteAs(po, staffEmail);
    const staff = await register(ctx, staffEmail);

    await as(ctx, staff)
      .post("/platform-invitations/accept", { token: invite.token })
      .expect(201);

    const second = await as(ctx, staff)
      .post("/platform-invitations/accept", { token: invite.token })
      .expect(410);
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(second.status).toBeLessThan(500);

    expect(await platformRolesFor(staff.userId)).toEqual([
      { role: "PLATFORM_STAFF", revoked_at: null },
    ]);
    const stored = await inviteById(invite.id);
    expect(stored.used_at).toBeInstanceOf(Date);
    expect(stored.accepted_user_id).toBe(staff.userId);
  });

  it("(c) an expired invitation is rejected (4xx) and grants no role", async () => {
    const po = await platformOwner();
    const staffEmail = uniqueEmail("pi-expired");
    const invite = await inviteAs(po, staffEmail);
    await ctx.owner.query(
      "UPDATE platform_invites SET expires_at = now() - interval '1 second' WHERE id = $1",
      [invite.id],
    );
    const staff = await register(ctx, staffEmail);

    const res = await as(ctx, staff)
      .post("/platform-invitations/accept", { token: invite.token })
      .expect(410);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);

    expect(await platformRolesFor(staff.userId)).toEqual([]);
    const stored = await inviteById(invite.id);
    expect(stored.used_at).toBeNull();
    expect(stored.accepted_user_id).toBeNull();
  });
});
