/**
 * FR-03.03 conversation inbox filters (real API + PostgreSQL test DB): filter=all|takeover|openCase,
 * customer-name search q (case-insensitive contains), invalid filter rejection and tenant isolation.
 *
 * Conversations are created through signed MOCK LINE webhooks; no request reaches LINE or an AI provider.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { signLineBody } from "../line/line-signature.js";
import {
  as,
  ownerWithStore,
  PASSWORD,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;

interface Shop {
  owner: Session;
  storeId: string;
  path: string;
  secret: string;
  bot: string;
}

let shopA: Shop;
let shopB: Shop;

interface ConversationItem {
  id: string;
  takeover: boolean;
  openCases: number;
  customer: { id: string; displayName: string | null };
}

const botId = () => `U${randomBytes(16).toString("hex")}`;

async function makeShop(name: string): Promise<Shop> {
  const { session: owner, storeId } = await ownerWithStore(ctx, uniqueEmail(name), `ร้าน ${name}`);
  const bot = botId();
  const secret = randomBytes(16).toString("hex");
  const c = await as(ctx, owner)
    .post("/store/line/credentials", {
      channelSecret: secret,
      channelAccessToken: `mock-token:${bot}`,
      currentPassword: PASSWORD,
    })
    .expect(201);
  const path = new URL(c.body.webhookUrl as string).pathname.replace(/^\/api/, "");
  await send({ path, secret, bot }, { destination: bot, events: [] });
  return { owner, storeId, path, secret, bot };
}

function send(s: Pick<Shop, "path" | "secret" | "bot">, body: object) {
  const raw = Buffer.from(JSON.stringify(body));
  return ctx
    .http()
    .post(s.path)
    .set("Content-Type", "application/json")
    .set("x-line-signature", signLineBody(raw, s.secret))
    .send(raw.toString())
    .expect(200);
}

/** Customer sends one text message through a signed MOCK LINE webhook. */
async function say(s: Shop, user: string, text: string): Promise<void> {
  const id = randomUUID();
  await send(s, {
    destination: s.bot,
    events: [
      {
        type: "message",
        webhookEventId: id,
        timestamp: Date.now(),
        deliveryContext: { isRedelivery: false },
        source: { type: "user", userId: user },
        replyToken: `rt-${id}`,
        message: { id: `m-${id}`, type: "text", text },
      },
    ],
  });
}

async function q(storeId: string, text: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    return (await ctx.owner.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

async function conversationFor(storeId: string, providerUserId: string) {
  const rows = await q(
    storeId,
    `SELECT c.id AS conversation_id, c.customer_id
       FROM conversations c
       JOIN customer_identities ci
         ON ci.merchant_id = c.merchant_id AND ci.customer_id = c.customer_id
      WHERE c.merchant_id = $1 AND ci.provider_user_id = $2`,
    [storeId, providerUserId],
  );
  expect(rows).toHaveLength(1);
  return rows[0] as { conversation_id: string; customer_id: string };
}

async function setName(storeId: string, customerId: string, name: string) {
  await q(storeId, "UPDATE customers SET display_name = $1 WHERE merchant_id = $2 AND id = $3", [
    name,
    storeId,
    customerId,
  ]);
}

const list = (owner: Session, query: string) =>
  as(ctx, owner).get(`/store/conversations?pageSize=100${query}`).expect(200);

const ids = (body: unknown) => (body as { items: ConversationItem[] }).items.map((i) => i.id);

let plainConv: string;
let takeoverConv: string;
let openCaseConv: string;

beforeAll(async () => {
  ctx = await startApp();
  shopA = await makeShop("inbox-filter-a");
  shopB = await makeShop("inbox-filter-b");

  const plainUser = botId();
  const takeoverUser = botId();
  const openCaseUser = botId();

  await say(shopA, plainUser, "สวัสดีครับ");
  await say(shopA, takeoverUser, "ขอคุยกับพนักงาน");
  await say(shopA, openCaseUser, "สินค้ามีปัญหา");

  const plain = await conversationFor(shopA.storeId, plainUser);
  const takeover = await conversationFor(shopA.storeId, takeoverUser);
  const openCase = await conversationFor(shopA.storeId, openCaseUser);
  plainConv = plain.conversation_id;
  takeoverConv = takeover.conversation_id;
  openCaseConv = openCase.conversation_id;

  await setName(shopA.storeId, plain.customer_id, "Somchai Plain");
  await setName(shopA.storeId, takeover.customer_id, "Alice Takeover");
  await setName(shopA.storeId, openCase.customer_id, "Bob Case");

  await as(ctx, shopA.owner)
    .post(`/store/conversations/${takeoverConv}/takeover`, { takeover: true })
    .expect(200);

  await as(ctx, shopA.owner)
    .post("/store/support-cases", {
      customerId: openCase.customer_id,
      conversationId: openCaseConv,
      orderId: null,
      category: "COMPLAINT",
      reason: "สินค้ามีปัญหา",
      customerReported: "สินค้ามีปัญหา",
      verifiedSummary: null,
    })
    .expect(201);
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-03.03 inbox conversation filters", () => {
  it("filter=all returns every conversation of the store with totals and flags", async () => {
    const res = await list(shopA.owner, "&filter=all");
    expect(res.body.total).toBe(3);
    expect(new Set(ids(res.body))).toEqual(new Set([plainConv, takeoverConv, openCaseConv]));
    const byId = new Map((res.body.items as ConversationItem[]).map((i) => [i.id, i]));
    expect(byId.get(plainConv)).toMatchObject({ takeover: false, openCases: 0 });
    expect(byId.get(takeoverConv)).toMatchObject({ takeover: true, openCases: 0 });
    expect(byId.get(openCaseConv)).toMatchObject({ takeover: false, openCases: 1 });
  });

  it("filter=takeover returns only conversations taken over by staff", async () => {
    const res = await list(shopA.owner, "&filter=takeover");
    expect(res.body.total).toBe(1);
    expect(ids(res.body)).toEqual([takeoverConv]);
  });

  it("filter=openCase returns only conversations with an open support case", async () => {
    const res = await list(shopA.owner, "&filter=openCase");
    expect(res.body.total).toBe(1);
    expect(ids(res.body)).toEqual([openCaseConv]);
  });

  it("q matches customer display name as a case-insensitive contains", async () => {
    const lower = await list(shopA.owner, "&filter=all&q=alice");
    expect(lower.body.total).toBe(1);
    expect(ids(lower.body)).toEqual([takeoverConv]);

    const upper = await list(shopA.owner, "&filter=all&q=ALICE");
    expect(ids(upper.body)).toEqual([takeoverConv]);

    const partial = await list(shopA.owner, "&filter=all&q=CHAI");
    expect(ids(partial.body)).toEqual([plainConv]);

    const combined = await list(shopA.owner, "&filter=openCase&q=BOB");
    expect(ids(combined.body)).toEqual([openCaseConv]);

    const none = await list(shopA.owner, "&filter=all&q=nobody-matches");
    expect(none.body.total).toBe(0);
    expect(none.body.items).toEqual([]);
  });

  it("rejects an invalid filter with 400", async () => {
    await as(ctx, shopA.owner).get("/store/conversations?filter=bogus").expect(400);
    await as(ctx, shopA.owner).get("/store/conversations?filter=TAKEOVER").expect(400);
  });

  it("another store never sees these conversations through any filter or search", async () => {
    for (const query of [
      "&filter=all",
      "&filter=takeover",
      "&filter=openCase",
      "&filter=all&q=alice",
      "&filter=all&q=bob",
    ]) {
      const res = await list(shopB.owner, query);
      expect(res.body.total).toBe(0);
      expect(res.body.items).toEqual([]);
    }
    await as(ctx, shopB.owner).get(`/store/conversations/${takeoverConv}`).expect(404);
  });
});
