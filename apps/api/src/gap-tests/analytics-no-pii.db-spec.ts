/**
 * FR-08.03 integration test (real API + PostgreSQL test DB): seed synthetic customers with distinctive names,
 * phones/addresses and inbound message text (plus account emails), then verify store dashboard and platform
 * dashboard/metrics GET payloads never contain those strings. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { AssistantService } from "../assistant/assistant.service.js";
import { signLineBody } from "../line/line-signature.js";
import {
  as,
  ownerWithStore,
  PASSWORD,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let assistant: AssistantService;
let owner: Session;
let storeStaff: Session;
let storeId: string;
let platformOwner: Session;
let platformStaff: Session;

let customerName: string;
let customerPhone: string;
let customerAddress: string;
let messageText: string;
const piiValues: string[] = [];

function expectNoPii(label: string, body: unknown) {
  const json = JSON.stringify(body);
  for (const value of piiValues) {
    expect({ label, value, leaked: json.includes(value) }).toEqual({
      label,
      value,
      leaked: false,
    });
  }
}

beforeAll(async () => {
  ctx = await startApp();
  assistant = ctx.app.get(AssistantService);
  const token = randomBytes(4).toString("hex");

  const owned = await ownerWithStore(ctx, uniqueEmail(`analytics-owner-${token}`), "ร้านวิเคราะห์");
  owner = owned.session;
  storeId = owned.storeId;

  const staffEmail = uniqueEmail(`analytics-staff-${token}`);
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  storeStaff = await register(ctx, staffEmail);
  await as(ctx, storeStaff)
    .post("/invitations/accept", { token: invite.body.token })
    .expect(201);

  platformOwner = await register(ctx, uniqueEmail("analytics-po"));
  platformStaff = await register(ctx, uniqueEmail("analytics-ps"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER'), ($2, 'PLATFORM_STAFF')",
    [platformOwner.userId, platformStaff.userId],
  );

  customerName = `Analytics-PII-Customer-${token}`;
  customerPhone = `+66-92-777-${String(Date.now()).slice(-4)}`;
  customerAddress = `Analytics-PII-Address-${token} 42/7`;
  messageText = `Analytics-PII-Message-${token} ขอสอบถามสถานะสินค้า`;
  piiValues.push(
    owner.email,
    storeStaff.email,
    customerName,
    customerPhone,
    customerAddress,
    messageText,
  );

  await as(ctx, owner)
    .post("/customers", {
      displayName: customerName,
      phone: customerPhone,
      address: customerAddress,
    })
    .expect(201);

  // Connect the MOCK LINE OA and store an inbound customer message carrying the distinctive text.
  const bot = `U${randomBytes(16).toString("hex")}`;
  const secret = randomBytes(16).toString("hex");
  const c = await as(ctx, owner)
    .post("/store/line/credentials", {
      channelSecret: secret,
      channelAccessToken: `mock-token:${bot}`,
      currentPassword: PASSWORD,
    })
    .expect(201);
  const path = new URL(c.body.webhookUrl as string).pathname.replace(/^\/api/, "");
  const verifyRaw = Buffer.from(JSON.stringify({ destination: bot, events: [] }));
  await ctx
    .http()
    .post(path)
    .set("Content-Type", "application/json")
    .set("x-line-signature", signLineBody(verifyRaw, secret))
    .send(verifyRaw.toString())
    .expect(200);

  const eventId = randomUUID();
  const raw = Buffer.from(
    JSON.stringify({
      destination: bot,
      events: [
        {
          type: "message",
          webhookEventId: eventId,
          timestamp: Date.now(),
          deliveryContext: { isRedelivery: false },
          source: { type: "user", userId: `U${randomBytes(16).toString("hex")}` },
          replyToken: `rt-${eventId}`,
          message: { id: `m-${eventId}`, type: "text", text: messageText },
        },
      ],
    }),
  );
  await ctx
    .http()
    .post(path)
    .set("Content-Type", "application/json")
    .set("x-line-signature", signLineBody(raw, secret))
    .send(raw.toString())
    .expect(200);
  await assistant.idle();
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-08.03 analytics payloads contain no PII", () => {
  it("store dashboard payload contains no customer/account PII or message text", async () => {
    const ownerDash = await as(ctx, owner).get("/store/dashboard").expect(200);
    expect(ownerDash.body.activity.inboundMessages).toBeGreaterThanOrEqual(1);
    expectNoPii("GET /store/dashboard (owner)", ownerDash.body);

    const staffDash = await as(ctx, storeStaff).get("/store/dashboard").expect(200);
    expect(staffDash.body.credits).toBeUndefined();
    expectNoPii("GET /store/dashboard (staff)", staffDash.body);
  });

  it("platform dashboard, metrics and platform store/billing payloads contain no PII", async () => {
    const poDash = await as(ctx, platformOwner).get("/platform/dashboard").expect(200);
    expect(poDash.body.stores.total).toBeGreaterThanOrEqual(1);
    expectNoPii("GET /platform/dashboard (owner)", poDash.body);

    const psDash = await as(ctx, platformStaff).get("/platform/dashboard").expect(200);
    expect(psDash.body.costs).toBeUndefined();
    expectNoPii("GET /platform/dashboard (staff)", psDash.body);

    const stores = await as(ctx, platformOwner).get("/platform/stores?limit=100").expect(200);
    expect(
      (stores.body as { id: string }[]).some((s) => s.id === storeId),
    ).toBe(true);
    expectNoPii("GET /platform/stores", stores.body);

    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const summary = await as(ctx, platformOwner)
      .get(
        `/platform/billing/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      )
      .expect(200);
    expect(
      (summary.body.items as { storeId: string }[]).some((r) => r.storeId === storeId),
    ).toBe(true);
    expectNoPii("GET /platform/billing/summary", summary.body);
  });
});
