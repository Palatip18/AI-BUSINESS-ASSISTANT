/**
 * TASK 009 integration tests — MOCK LINE provider + synthetic webhooks signed exactly like LINE (HMAC-SHA256 of the
 * raw body with the channel secret). These are NOT live LINE tests: no request reaches api.line.me.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import {
  as,
  PASSWORD,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";
import { LINE_CLIENT, type MockLineClient } from "./line-client.js";
import { signLineBody } from "./line-signature.js";

let ctx: TestContext;
let ownerA: Session;
let storeA: string;
let ownerB: Session;
let storeB: string;

const botId = () => `U${randomBytes(16).toString("hex")}`;
const secret = () => randomBytes(16).toString("hex");

function webhookPath(url: string) {
  return new URL(url).pathname.replace(/^\/api/, "");
}

function post(path: string, body: object, channelSecret: string | null) {
  const raw = Buffer.from(JSON.stringify(body));
  const req = ctx.http().post(path).set("Content-Type", "application/json");
  if (channelSecret) req.set("x-line-signature", signLineBody(raw, channelSecret));
  return req.send(raw.toString());
}

function textEvent(userId: string, text: string, eventId = randomUUID()) {
  return {
    type: "message",
    webhookEventId: eventId,
    timestamp: Date.now(),
    deliveryContext: { isRedelivery: false },
    source: { type: "user", userId },
    replyToken: "reply-token-synthetic",
    message: { id: `m-${eventId}`, type: "text", text },
  };
}

async function connectAndVerify(owner: Session, bot: string, chSecret: string) {
  const connected = await as(ctx, owner)
    .post("/store/line/credentials", {
      channelSecret: chSecret,
      channelAccessToken: `mock-token:${bot}`,
      currentPassword: PASSWORD,
    })
    .expect(201);
  const path = webhookPath(connected.body.webhookUrl as string);
  await post(path, { destination: bot, events: [] }, chSecret).expect(200);
  return path;
}

beforeAll(async () => {
  ctx = await startApp();
  ({ session: ownerA, storeId: storeA } = await ownerWithStore(
    ctx,
    uniqueEmail("line-a"),
    "ร้าน LINE A",
  ));
  ({ session: ownerB, storeId: storeB } = await ownerWithStore(
    ctx,
    uniqueEmail("line-b"),
    "ร้าน LINE B",
  ));
});
afterAll(async () => {
  await ctx.close();
});

async function tenantQuery(merchantId: string, sql: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
  const r = await ctx.owner.query(sql, params);
  await ctx.owner.query("COMMIT");
  return r.rows as Record<string, unknown>[];
}

describe("connect and verify a LINE OA (MOCK provider)", () => {
  it("requires the Owner's re-authentication and a token accepted by Get Bot Info", async () => {
    const bot = botId();
    await as(ctx, ownerA)
      .post("/store/line/credentials", {
        channelSecret: secret(),
        channelAccessToken: `mock-token:${bot}`,
        currentPassword: "wrong-password-xx",
      })
      .expect(401);
    await as(ctx, ownerA)
      .post("/store/line/credentials", {
        channelSecret: secret(),
        channelAccessToken: "not-a-valid-token-value-xx",
        currentPassword: PASSWORD,
      })
      .expect(422);
  });

  it("stays pending until a webhook signed with the candidate secret carries the bot's destination", async () => {
    const bot = botId();
    const s = secret();
    const connected = await as(ctx, ownerA)
      .post("/store/line/credentials", {
        channelSecret: s,
        channelAccessToken: `mock-token:${bot}`,
        currentPassword: PASSWORD,
      })
      .expect(201);
    expect(connected.body.status).toBe("PENDING_VERIFICATION");
    const path = webhookPath(connected.body.webhookUrl as string);
    expect((await as(ctx, ownerA).get("/store/line").expect(200)).body).toMatchObject({
      connected: false,
      provider: "MOCK",
      pendingVerification: true,
    });

    await post(path, { destination: bot, events: [] }, secret()).expect(401); // wrong secret
    await post(path, { destination: botId(), events: [] }, s).expect(403); // destination is another bot
    await post(path, { destination: bot, events: [] }, s).expect(200);
    const status = (await as(ctx, ownerA).get("/store/line").expect(200)).body;
    expect(status).toMatchObject({
      connected: true,
      status: "ACTIVE",
      pendingVerification: false,
      botUserIdSuffix: bot.slice(-6),
    });
    expect(JSON.stringify(status)).not.toContain(s);
  });

  it("promotes a token-only rotation (same secret, new token) after its signed verification", async () => {
    const bot = botId();
    const s = secret();
    const path = await connectAndVerify(ownerB, bot, s);
    const rotated = await as(ctx, ownerB)
      .post("/store/line/credentials", {
        channelSecret: s,
        channelAccessToken: `mock-token:${bot}`,
        currentPassword: PASSWORD,
      })
      .expect(201);
    expect(webhookPath(rotated.body.webhookUrl as string)).toBe(path);
    expect((await as(ctx, ownerB).get("/store/line")).body.pendingVerification).toBe(true);
    await post(path, { destination: bot, events: [] }, s).expect(200);
    expect((await as(ctx, ownerB).get("/store/line")).body).toMatchObject({
      connected: true,
      pendingVerification: false,
    });
    await as(ctx, ownerB).post("/store/line/disconnect", { currentPassword: PASSWORD }).expect(204);
  });

  it("stores credentials only encrypted and never returns them through any API", async () => {
    const rows = await tenantQuery(
      storeA,
      "SELECT kind, status, ciphertext, octet_length(nonce) AS n, octet_length(auth_tag) AS t, key_version FROM line_credentials WHERE status = 'ACTIVE'",
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.n).toBe(12);
      expect(r.t).toBe(16);
      expect(Buffer.from(r.ciphertext as Buffer).toString("utf8")).not.toMatch(
        /mock-token|^[0-9a-f]{32}$/,
      );
    }
  });
});

describe("webhook ingress (SEC-05, AC-04; MOCK)", () => {
  let path: string;
  let s: string;
  let bot: string;
  beforeAll(async () => {
    bot = botId();
    s = secret();
    path = await connectAndVerify(ownerB, bot, s);
  });

  it("rejects missing, forged and foreign signatures before processing", async () => {
    const body = {
      destination: bot,
      events: [textEvent("Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "hi")],
    };
    await post(path, body, null).expect(401);
    await post(path, body, secret()).expect(401);
    const raw = Buffer.from(JSON.stringify(body));
    await ctx
      .http()
      .post(path)
      .set("Content-Type", "application/json")
      .set("x-line-signature", signLineBody(raw, s))
      .send(JSON.stringify({ ...body, destination: bot, tampered: true }))
      .expect(401); // body changed after signing
    await post(`/webhooks/line/${randomUUID()}`, body, s).expect(404);
    expect(await tenantQuery(storeB, "SELECT id FROM messages")).toHaveLength(0);
  });

  it("stores a customer message once even when LINE redelivers the event", async () => {
    const user = `U${randomBytes(16).toString("hex")}`;
    const ev = textEvent(user, "สวัสดีค่ะ มีเสื้อสีดำไหม");
    await post(path, { destination: bot, events: [ev] }, s).expect(200);
    await post(
      path,
      { destination: bot, events: [{ ...ev, deliveryContext: { isRedelivery: true } }] },
      s,
    ).expect(200);
    const msgs = await tenantQuery(storeB, "SELECT body, direction, sender_type FROM messages");
    expect(msgs).toEqual([
      { body: "สวัสดีค่ะ มีเสื้อสีดำไหม", direction: "INBOUND", sender_type: "CUSTOMER" },
    ]);
    const ids = await tenantQuery(storeB, "SELECT provider_user_id FROM customer_identities");
    expect(ids).toEqual([{ provider_user_id: user }]);
    // Store A sees nothing of store B's conversation.
    expect(await tenantQuery(storeA, "SELECT id FROM messages")).toHaveLength(0);
    // The reply token is never stored.
    const events = await tenantQuery(storeB, "SELECT * FROM webhook_events");
    expect(JSON.stringify(events)).not.toContain("reply-token-synthetic");
  });

  it("refuses to bind the same LINE OA to a second store", async () => {
    const dupSecret = secret();
    const connected = await as(ctx, ownerA)
      .post("/store/line/credentials", {
        channelSecret: dupSecret,
        channelAccessToken: `mock-token:${bot}`,
        currentPassword: PASSWORD,
      })
      .expect(201);
    await post(
      webhookPath(connected.body.webhookUrl as string),
      { destination: bot, events: [] },
      dupSecret,
    ).expect(403);
  });

  it("lets staff see status but not change credentials; disconnect stops processing", async () => {
    const staffEmail = uniqueEmail("line-staff");
    const invite = await as(ctx, ownerB)
      .post("/store/invitations", { email: staffEmail })
      .expect(201);
    const staff = await register(ctx, staffEmail);
    await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
    expect((await as(ctx, staff).get("/store/line").expect(200)).body.connected).toBe(true);
    await as(ctx, staff)
      .post("/store/line/credentials", {
        channelSecret: secret(),
        channelAccessToken: `mock-token:${botId()}`,
        currentPassword: PASSWORD,
      })
      .expect(403);

    await as(ctx, ownerB)
      .post("/store/line/disconnect", { currentPassword: "wrong-password-xx" })
      .expect(401);
    await as(ctx, ownerB).post("/store/line/disconnect", { currentPassword: PASSWORD }).expect(204);
    await post(
      path,
      { destination: bot, events: [textEvent(`U${randomBytes(16).toString("hex")}`, "after")] },
      s,
    ).expect(404);
    const creds = await tenantQuery(storeB, "SELECT DISTINCT status FROM line_credentials");
    expect(creds).toEqual([{ status: "RETIRED" }]);
    expect(ctx.app.get<MockLineClient>(LINE_CLIENT).mode).toBe("MOCK");
  });
});
