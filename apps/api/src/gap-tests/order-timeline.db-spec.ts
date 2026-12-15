/**
 * FR-05.05 order timeline integration test against the real API + PostgreSQL test DB.
 * The API exposes the OrderEvent timeline on GET /orders/:id (`events`). There is no separate
 * "packed" state/endpoint in the state machine; the fulfilment transition after payment is
 * PAID_WAITING_ADDRESS -> READY_TO_SHIP via PUT /orders/:id/address, followed by POST /ship.
 * Asserts one ordered actor-attributed event per transition.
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
let ownerMemberId: string;
let staffMemberId: string;

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

beforeAll(async () => {
  ctx = await startApp();
  const ownerEmail = uniqueEmail("gap-timeline-owner");
  const staffEmail = uniqueEmail("gap-timeline-staff");
  const owned = await ownerWithStore(ctx, ownerEmail, "ร้านไทม์ไลน์");
  owner = owned.session;
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านไทม์ไลน์",
      holdMinutes: 30,
      salesPolicy: null,
      paymentPolicy: null,
      shippingPolicy: null,
      shippingFeeMinor: 5000,
      freeShippingMinSubtotalMinor: 100000,
      bankInstruction: "บัญชีจำลอง",
    })
    .expect(200);

  const invite = await as(ctx, owner)
    .post("/store/invitations", { email: staffEmail })
    .expect(201);
  staff = await register(ctx, staffEmail);
  await as(ctx, staff)
    .post("/invitations/accept", { token: invite.body.token })
    .expect(201);

  const members = (await as(ctx, owner).get("/store/members").expect(200)).body as Array<{
    id: string;
    email: string;
    role: string;
  }>;
  ownerMemberId = members.find((m) => m.email === ownerEmail)!.id;
  staffMemberId = members.find((m) => m.email === staffEmail)!.id;
  expect(ownerMemberId).toEqual(expect.any(String));
  expect(staffMemberId).toEqual(expect.any(String));
  expect(ownerMemberId).not.toBe(staffMemberId);
});

afterAll(async () => {
  await ctx.close();
});

function uploadEvidence(session: Session, orderId: string) {
  return ctx
    .http()
    .post(`/orders/${orderId}/evidence`)
    .set("Cookie", session.cookie)
    .set("Origin", ORIGIN)
    .set("x-csrf-token", session.csrf)
    .attach("file", PNG, { filename: "slip.png", contentType: "image/png" });
}

describe("FR-05.05 order timeline", () => {
  it("records one ordered, actor-attributed OrderEvent per transition through confirm, paid, ready-to-ship and shipped", async () => {
    const product = await as(ctx, owner)
      .post("/catalog/products", {
        name: "สินค้าไทม์ไลน์",
        category: "ทดสอบ",
        description: null,
        salesUnit: "ชิ้น",
        variants: [
          { sku: "GAP-TIMELINE-01", label: "มาตรฐาน", priceMinor: 10000, initialStock: 5 },
        ],
      })
      .expect(201);
    const variantId = product.body.variants[0].id as string;
    const customerId = (
      await as(ctx, owner).post("/customers", { displayName: "ลูกค้าไทม์ไลน์" }).expect(201)
    ).body.id as string;

    const draft = (
      await as(ctx, owner)
        .post("/orders", { customerId, items: [{ variantId, qty: 1 }] })
        .expect(201)
    ).body;

    const confirmed = await as(ctx, owner)
      .post(`/orders/${draft.id}/confirm`, {
        version: draft.version,
        summaryHash: draft.quote.summaryHash,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    expect(confirmed.body.state).toBe("RESERVED_WAITING_PAYMENT");

    const totalMinor = confirmed.body.totalMinor as number;
    const paymentId = (await uploadEvidence(owner, draft.id).expect(201)).body
      .paymentId as string;
    const paid = await as(ctx, owner)
      .post(`/payments/${paymentId}/verify`, {
        decision: "CONFIRM",
        amountMinor: totalMinor,
        reference: `REF-${randomUUID()}`,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    expect(paid.body).toEqual({
      status: "CONFIRMED",
      orderState: "PAID_WAITING_ADDRESS",
    });

    const addressed = await as(ctx, staff)
      .put(`/orders/${draft.id}/address`, {
        recipientName: "คุณทดสอบ",
        phone: "080-000-0001",
        address: "1 ถนนทดสอบ เขตจำลอง กรุงเทพ 10000",
      })
      .expect(200);
    expect(addressed.body.state).toBe("READY_TO_SHIP");

    const shipped = await as(ctx, staff)
      .post(`/orders/${draft.id}/ship`, {
        carrier: "ไปรษณีย์ไทย",
        trackingCode: "TH-TIMELINE-001",
      })
      .expect(200);
    expect(shipped.body.state).toBe("SHIPPED");

    const detail = await as(ctx, owner).get(`/orders/${draft.id}`).expect(200);
    const events = detail.body.events as Array<{
      type: string;
      oldState: string | null;
      newState: string;
      actorMemberId: string | null;
      createdAt: string;
    }>;

    expect(events).toHaveLength(5);
    expect(events.map((e) => e.type)).toEqual([
      "ORDER_DRAFTED",
      "ORDER_CONFIRMED",
      "PAYMENT_CONFIRMED",
      "ADDRESS_VALIDATED",
      "ORDER_SHIPPED",
    ]);
    expect(events.map((e) => e.oldState)).toEqual([
      null,
      "DRAFT",
      "RESERVED_WAITING_PAYMENT",
      "PAID_WAITING_ADDRESS",
      "READY_TO_SHIP",
    ]);
    expect(events.map((e) => e.newState)).toEqual([
      "DRAFT",
      "RESERVED_WAITING_PAYMENT",
      "PAID_WAITING_ADDRESS",
      "READY_TO_SHIP",
      "SHIPPED",
    ]);

    // One event per transition: each event's oldState continues the previous newState.
    for (let i = 1; i < events.length; i += 1) {
      expect(events[i]!.oldState).toBe(events[i - 1]!.newState);
    }

    // Ordered ascending by createdAt.
    const times = events.map((e) => new Date(e.createdAt).getTime());
    expect(times.every((t) => Number.isFinite(t))).toBe(true);
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i]!).toBeGreaterThanOrEqual(times[i - 1]!);
    }

    // Actor info: owner drove draft/confirm/payment, staff drove address/ready-to-ship/ship.
    expect(events.every((e) => typeof e.actorMemberId === "string")).toBe(true);
    expect(events.map((e) => e.actorMemberId)).toEqual([
      ownerMemberId,
      ownerMemberId,
      ownerMemberId,
      staffMemberId,
      staffMemberId,
    ]);
  });
});
