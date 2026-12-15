import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  as,
  ownerWithStore,
  register,
  startApp,
  uniqueEmail,
  type Session,
  type TestContext,
} from "../testing/http.js";

describe("customers and support cases (db integration)", () => {
  let ctx: TestContext;
  let ownerA: Session;
  let storeA: string;
  let ownerB: Session;
  let storeB: string;
  let staff: Session;
  let staffMemberId: string;

  /** Raw, tenant-scoped query: RLS requires app.merchant_id to be set inside a transaction. */
  const q = async <T = { id: string }>(
    merchantId: string,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> => {
    await ctx.owner.query("BEGIN");
    try {
      await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
      const result = await ctx.owner.query(sql, params);
      await ctx.owner.query("COMMIT");
      return result.rows as T[];
    } catch (err) {
      await ctx.owner.query("ROLLBACK");
      throw err;
    }
  };

  beforeAll(async () => {
    ctx = await startApp();

    const a = await ownerWithStore(ctx, uniqueEmail("cc-a"), "Store A");
    ownerA = a.session;
    storeA = a.storeId;

    const b = await ownerWithStore(ctx, uniqueEmail("cc-b"), "Store B");
    ownerB = b.session;
    storeB = b.storeId;

    const staffEmail = uniqueEmail("cc-staff");
    const token = (
      await as(ctx, ownerA).post("/store/invitations", { email: staffEmail }).expect(201)
    ).body.token as string;
    staff = await register(ctx, staffEmail);
    await as(ctx, staff).post("/invitations/accept", { token }).expect(201);

    const members = await q(
      storeA,
      "SELECT id FROM merchant_members WHERE merchant_id = $1 AND user_id = $2",
      [storeA, staff.userId],
    );
    staffMemberId = members[0]!.id;
  });

  afterAll(async () => {
    await ctx.close();
  });

  const createCustomer = async (session: Session, displayName: string): Promise<string> => {
    const res = await as(ctx, session)
      .post("/customers", { displayName, phone: null, address: null })
      .expect(201);
    return (res.body as { id: string }).id;
  };

  const createCase = async (
    session: Session,
    customerId: string,
    category = "COMPLAINT",
  ): Promise<{ id: string; status: string; category: string; existing: boolean }> => {
    const res = await as(ctx, session)
      .post("/store/support-cases", {
        customerId,
        conversationId: null,
        orderId: null,
        category,
        reason: "Synthetic test reason",
        customerReported: null,
        verifiedSummary: null,
      })
      .expect(201);
    return res.body as { id: string; status: string; category: string; existing: boolean };
  };

  it("customer update by staff works; archive by staff is 403; archive by owner works; archived customer is absent from GET /customers and PATCH returns 404; second archive 404", async () => {
    const id = await createCustomer(ownerA, "CC1 Customer");

    const updated = await as(ctx, staff)
      .patch(`/customers/${id}`, { displayName: "CC1 Updated", phone: null, address: null })
      .expect(200);
    expect(updated.body.displayName).toBe("CC1 Updated");

    await as(ctx, staff).post(`/customers/${id}/archive`).expect(403);
    await as(ctx, ownerA).post(`/customers/${id}/archive`).expect(200);

    const list = await as(ctx, ownerA).get("/customers?search=CC1").expect(200);
    expect((list.body.items as Array<{ id: string }>).map((c) => c.id)).not.toContain(id);

    await as(ctx, ownerA)
      .patch(`/customers/${id}`, { displayName: "CC1 Again", phone: null, address: null })
      .expect(404);
    await as(ctx, ownerA).post(`/customers/${id}/archive`).expect(404);
  });

  it("store B cannot PATCH or archive store A's customer (404) and its GET /customers does not list it", async () => {
    const id = await createCustomer(ownerA, "CC2 Customer");

    await as(ctx, ownerB)
      .patch(`/customers/${id}`, { displayName: "Hijacked", phone: null, address: null })
      .expect(404);
    await as(ctx, ownerB).post(`/customers/${id}/archive`).expect(404);

    const list = await as(ctx, ownerB).get("/customers?search=CC2").expect(200);
    expect((list.body.items as Array<{ id: string }>).map((c) => c.id)).not.toContain(id);
  });

  it("staff creates a case; duplicate create returns same id with existing true; list OPEN filtered by category contains it; assigned=none contains it", async () => {
    const customerId = await createCustomer(ownerA, "CC3 Customer");
    const created = await createCase(staff, customerId, "COMPLAINT");
    expect(created.status).toBe("OPEN");
    expect(created.category).toBe("COMPLAINT");
    expect(created.existing).toBe(false);

    const duplicate = await createCase(staff, customerId, "COMPLAINT");
    expect(duplicate.id).toBe(created.id);
    expect(duplicate.existing).toBe(true);

    const byCategory = await as(ctx, staff)
      .get("/store/support-cases?status=OPEN&category=COMPLAINT")
      .expect(200);
    expect((byCategory.body.items as Array<{ id: string }>).map((c) => c.id)).toContain(created.id);
    expect(byCategory.body.total).toBeGreaterThanOrEqual(1);

    const unassigned = await as(ctx, staff)
      .get("/store/support-cases?status=OPEN&assigned=none")
      .expect(200);
    expect((unassigned.body.items as Array<{ id: string }>).map((c) => c.id)).toContain(created.id);
  });

  it("assign to staff member then assigned=me (as staff) lists it; assigning store B's owner member id returns 404", async () => {
    const customerId = await createCustomer(ownerA, "CC4 Customer");
    const created = await createCase(staff, customerId, "PAYMENT_ISSUE");

    const assigned = await as(ctx, ownerA)
      .post(`/store/support-cases/${created.id}/assign`, { memberId: staffMemberId })
      .expect(200);
    expect(assigned.body.assignedMemberId).toBe(staffMemberId);

    const mine = await as(ctx, staff)
      .get("/store/support-cases?status=OPEN&assigned=me")
      .expect(200);
    expect((mine.body.items as Array<{ id: string }>).map((c) => c.id)).toContain(created.id);

    const [storeBOwner] = await q(
      storeB,
      "SELECT id FROM merchant_members WHERE merchant_id = $1 AND user_id = $2",
      [storeB, ownerB.userId],
    );
    await as(ctx, ownerA)
      .post(`/store/support-cases/${created.id}/assign`, { memberId: storeBOwner!.id })
      .expect(404);
  });

  it("note, resolve (aiResumed false for non-handoff), resolve again 409, reopen then status OPEN, events in order", async () => {
    const customerId = await createCustomer(ownerA, "CC5 Customer");
    const created = await createCase(staff, customerId, "SHIPPING_ISSUE");

    await as(ctx, ownerA)
      .post(`/store/support-cases/${created.id}/assign`, { memberId: staffMemberId })
      .expect(200);
    await as(ctx, staff)
      .post(`/store/support-cases/${created.id}/notes`, { note: "Synthetic note one" })
      .expect(200);

    const resolved = await as(ctx, staff)
      .post(`/store/support-cases/${created.id}/resolve`, { note: "Synthetic resolution" })
      .expect(200);
    expect(resolved.body.status).toBe("RESOLVED");
    expect(resolved.body.aiResumed).toBe(false);

    await as(ctx, staff)
      .post(`/store/support-cases/${created.id}/resolve`, { note: "Synthetic second resolution" })
      .expect(409);

    const reopened = await as(ctx, staff)
      .post(`/store/support-cases/${created.id}/reopen`)
      .expect(200);
    expect(reopened.body.status).toBe("OPEN");

    const events = await as(ctx, staff)
      .get(`/store/support-cases/${created.id}/events`)
      .expect(200);
    const expected = ["CREATED_BY_STAFF", "ASSIGNED", "NOTE", "RESOLVED", "REOPENED"];
    const types = (events.body as Array<{ type: string }>)
      .map((e) => e.type)
      .filter((t) => expected.includes(t));
    expect(types).toEqual(expected);
  });

  it("store B cannot see (list), assign, resolve or reopen store A's case", async () => {
    const customerId = await createCustomer(ownerA, "CC6 Customer");
    const created = await createCase(staff, customerId, "OTHER");

    const list = await as(ctx, ownerB).get("/store/support-cases?status=OPEN").expect(200);
    expect((list.body.items as Array<{ id: string }>).map((c) => c.id)).not.toContain(created.id);

    const mutations = [
      () =>
        as(ctx, ownerB).post(`/store/support-cases/${created.id}/assign`, {
          memberId: null,
        }),
      () =>
        as(ctx, ownerB).post(`/store/support-cases/${created.id}/resolve`, {
          note: "Synthetic cross-store resolve",
        }),
      () => as(ctx, ownerB).post(`/store/support-cases/${created.id}/reopen`),
    ];
    for (const mutate of mutations) {
      const res = await mutate();
      expect([404, 409]).toContain(res.status);
    }
  });

  it("creating a case for a customer of store B from store A returns 404; category HACK returns 400", async () => {
    const foreignCustomerId = await createCustomer(ownerB, "CC7 Foreign Customer");
    await as(ctx, ownerA)
      .post("/store/support-cases", {
        customerId: foreignCustomerId,
        conversationId: null,
        orderId: null,
        category: "COMPLAINT",
        reason: "Synthetic cross-store case",
        customerReported: null,
        verifiedSummary: null,
      })
      .expect(404);

    const ownCustomerId = await createCustomer(ownerA, "CC7 Own Customer");
    await as(ctx, ownerA)
      .post("/store/support-cases", {
        customerId: ownCustomerId,
        conversationId: null,
        orderId: null,
        category: "HACK",
        reason: "Synthetic bad category",
        customerReported: null,
        verifiedSummary: null,
      })
      .expect(400);
  });
});
