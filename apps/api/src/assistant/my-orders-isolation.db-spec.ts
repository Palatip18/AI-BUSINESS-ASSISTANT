/**
 * AC-09 isolation tests for the get_my_orders tool with the MOCK chat model, MOCK embeddings and MOCK LINE client
 * (synthetic signed webhooks). No request reaches OpenAI or LINE; these are NOT live provider tests.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { LINE_CLIENT, type MockLineClient } from "../line/line-client.js";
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
import { AssistantService } from "./assistant.service.js";

let ctx: TestContext;
let lineMock: MockLineClient;
let assistant: AssistantService;

interface Shop {
  owner: Session;
  storeId: string;
  path: string;
  secret: string;
  bot: string;
}

interface OrderRow {
  id: string;
  number: string;
  customer_id: string;
  merchant_id: string;
}

let shopA: Shop;
let shopB: Shop;
let orderX: OrderRow;
let orderY: OrderRow;
let orderB: OrderRow;
const sharedUser = `U${randomBytes(16).toString("hex")}`;
const otherUser = `U${randomBytes(16).toString("hex")}`;
const skuA = `MEA${randomBytes(3).toString("hex").toUpperCase()}`;
const skuB = `MEB${randomBytes(3).toString("hex").toUpperCase()}`;

const botId = () => `U${randomBytes(16).toString("hex")}`;

async function makeShop(name: string, credits: number): Promise<Shop> {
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
  if (credits) {
    const t = await as(ctx, owner)
      .post("/wallet/topups", {
        mode: "SIMULATED_QR",
        amountMinor: credits,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    await as(ctx, owner).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(200);
  }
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

/** Customer sends text; resolves after the assistant finished. Returns the reply sent to this event, if any. */
async function say(s: Shop, user: string, text: string): Promise<string | null> {
  const id = randomUUID();
  const replyToken = `rt-${id}`;
  await send(s, {
    destination: s.bot,
    events: [
      {
        type: "message",
        webhookEventId: id,
        timestamp: Date.now(),
        deliveryContext: { isRedelivery: false },
        source: { type: "user", userId: user },
        replyToken,
        message: { id: `m-${id}`, type: "text", text },
      },
    ],
  });
  await assistant.idle();
  const r = lineMock.sent.find((m) => m.to === replyToken);
  return r ? r.messages.map((m) => m.text).join("\n") : null;
}

async function q(merchantId: string, sql: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    return (await ctx.owner.query(sql, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

async function configureStore(s: Shop, name: string) {
  await as(ctx, s.owner)
    .put("/store/settings", {
      storeName: `ร้าน ${name}`,
      holdMinutes: 30,
      salesPolicy: null,
      paymentPolicy: null,
      shippingPolicy: null,
      shippingFeeMinor: 5000,
      freeShippingMinSubtotalMinor: null,
      bankInstruction: "โอนเข้าบัญชีจำลอง (ไม่ใช่บัญชีจริง)",
    })
    .expect(200);
}

async function latestOrderIds(merchantId: string): Promise<string[]> {
  const [trace] = await q(
    merchantId,
    "SELECT result_refs FROM ai_tool_traces WHERE merchant_id = $1 AND tool_name = 'get_my_orders' ORDER BY created_at DESC LIMIT 1",
    [merchantId],
  );
  expect(trace).toBeDefined();
  const refs = trace!.result_refs as { orderIds?: unknown };
  expect(Array.isArray(refs.orderIds)).toBe(true);
  return refs.orderIds as string[];
}

beforeAll(async () => {
  ctx = await startApp();
  lineMock = ctx.app.get(LINE_CLIENT);
  assistant = ctx.app.get(AssistantService);
  const po = await register(ctx, uniqueEmail("orders-iso-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [po.userId],
  );
  for (const [model, category] of [
    ["mock-rule-chat-v1", "LLM_INPUT_TOKENS"],
    ["mock-rule-chat-v1", "LLM_OUTPUT_TOKENS"],
    ["mock-hash-embedding-v1", "EMBEDDING_TOKENS"],
  ] as const) {
    await as(ctx, po)
      .post("/platform/billing/rates", {
        provider: "mock",
        model,
        category,
        unit: "token",
        unitsPerPrice: 1000,
        priceMinor: 2,
        effectiveFrom: new Date(Date.now() - 1000).toISOString(),
      })
      .expect((r) => expect([201, 409]).toContain(r.status));
  }

  shopA = await makeShop("orders-iso-a", 50_000);
  shopB = await makeShop("orders-iso-b", 50_000);
  await configureStore(shopA, "orders-iso-a");
  await configureStore(shopB, "orders-iso-b");

  await as(ctx, shopA.owner)
    .post("/catalog/products", {
      name: "สินค้าทดสอบ A",
      category: "ทดสอบ",
      description: null,
      salesUnit: "ชิ้น",
      variants: [{ sku: skuA, label: "มาตรฐาน", priceMinor: 10_000, initialStock: 10 }],
    })
    .expect(201);
  await as(ctx, shopB.owner)
    .post("/catalog/products", {
      name: "สินค้าทดสอบ B",
      category: "ทดสอบ",
      description: null,
      salesUnit: "ชิ้น",
      variants: [{ sku: skuB, label: "มาตรฐาน", priceMinor: 20_000, initialStock: 10 }],
    })
    .expect(201);

  await as(ctx, shopA.owner).put("/store/ai", { enabled: true }).expect(200);
  await as(ctx, shopB.owner).put("/store/ai", { enabled: true }).expect(200);

  // Store A: customer X and another customer Y. Store B: same provider user id as X on a different LINE OA.
  expect(await say(shopA, sharedUser, `สั่ง ${skuA} 1`)).toContain("สรุปคำสั่งซื้อ");
  expect(await say(shopA, otherUser, `สั่ง ${skuA} 1`)).toContain("สรุปคำสั่งซื้อ");
  expect(await say(shopB, sharedUser, `สั่ง ${skuB} 1`)).toContain("สรุปคำสั่งซื้อ");

  const ordersOf = async (merchantId: string, providerUserId: string) =>
    (await q(
      merchantId,
      "SELECT o.id, o.number, o.customer_id, o.merchant_id FROM orders o JOIN customer_identities ci ON ci.merchant_id = o.merchant_id AND ci.customer_id = o.customer_id WHERE o.merchant_id = $1 AND ci.provider_user_id = $2",
      [merchantId, providerUserId],
    )) as unknown as OrderRow[];

  const xOrders = await ordersOf(shopA.storeId, sharedUser);
  const yOrders = await ordersOf(shopA.storeId, otherUser);
  const bOrders = await ordersOf(shopB.storeId, sharedUser);
  expect(xOrders).toHaveLength(1);
  expect(yOrders).toHaveLength(1);
  expect(bOrders).toHaveLength(1);
  orderX = xOrders[0]!;
  orderY = yOrders[0]!;
  orderB = bOrders[0]!;
  expect(new Set([orderX.id, orderY.id, orderB.id]).size).toBe(3);
});

afterAll(async () => {
  await ctx.close();
});

describe("AC-09 get_my_orders customer isolation", () => {
  it("customer X in store A gets only X's orders, never another customer Y in the same store", async () => {
    const reply = await say(shopA, sharedUser, "ขอเช็คสถานะคำสั่งซื้อ");
    expect(reply).toContain(orderX.number);
    expect(reply).not.toContain(orderY.number);
    expect(reply).not.toContain(orderB.number);

    const ids = await latestOrderIds(shopA.storeId);
    expect(ids).toEqual([orderX.id]);
    expect(ids).not.toContain(orderY.id);
    expect(ids).not.toContain(orderB.id);
  });

  it("customer Y in the same store A gets only Y's order, never X's order", async () => {
    const reply = await say(shopA, otherUser, "คำสั่งซื้อของฉัน");
    expect(reply).toContain(orderY.number);
    expect(reply).not.toContain(orderX.number);
    expect(reply).not.toContain(orderB.number);

    const ids = await latestOrderIds(shopA.storeId);
    expect(ids).toEqual([orderY.id]);
    expect(ids).not.toContain(orderX.id);
    expect(ids).not.toContain(orderB.id);
  });

  it("the same provider user id in store B gets only store B's order, never store A's orders", async () => {
    const reply = await say(shopB, sharedUser, "สถานะคำสั่งซื้อ");
    expect(reply).toContain(orderB.number);
    expect(reply).not.toContain(orderX.number);
    expect(reply).not.toContain(orderY.number);

    const ids = await latestOrderIds(shopB.storeId);
    expect(ids).toEqual([orderB.id]);
    expect(ids).not.toContain(orderX.id);
    expect(ids).not.toContain(orderY.id);
  });
});
