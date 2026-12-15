/**
 * Extra integration tests for the AI assistant over LINE with the MOCK chat model, MOCK embeddings and the MOCK
 * LINE client (synthetic signed webhooks). No request reaches OpenAI or LINE; these are NOT live provider tests.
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
let shopA: Shop;
let shopB: Shop;
const SKU = `EX${randomBytes(3).toString("hex").toUpperCase()}`;

interface SupportCaseItem {
  id: string;
  reason: string;
  conversationId: string;
  createdAt: string;
}

let firstCaseConversationId: string;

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

beforeAll(async () => {
  ctx = await startApp();
  lineMock = ctx.app.get(LINE_CLIENT);
  assistant = ctx.app.get(AssistantService);
  const po = await register(ctx, uniqueEmail("ai-po"));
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
      .expect((r) => expect([201, 409]).toContain(r.status)); // shared demo rate may already be in force
  }

  shopA = await makeShop("ai-extra-a", 50_000);
  shopB = await makeShop("ai-extra-b", 50_000);
  await configureStore(shopA, "ai-extra-a");
  await configureStore(shopB, "ai-extra-b");

  await as(ctx, shopA.owner)
    .post("/catalog/products", {
      name: "กาแฟคั่วกลาง",
      category: "กาแฟ",
      description: null,
      salesUnit: "ถุง",
      variants: [{ sku: SKU, label: "250 กรัม", priceMinor: 25_000, initialStock: 10 }],
    })
    .expect(201);

  const k = await as(ctx, shopA.owner)
    .post("/store/knowledge", {
      kind: "SHIPPING",
      title: "การจัดส่ง",
      body: "ร้านจัดส่งทุกวันจันทร์ถึงศุกร์ ค่าส่ง 50 บาท",
    })
    .expect(201);
  await as(ctx, shopA.owner)
    .post(`/store/knowledge/${k.body.id}/approve`)
    .expect((r) => expect([200, 201]).toContain(r.status));

  await as(ctx, shopA.owner).put("/store/ai", { enabled: true }).expect(200);
  await as(ctx, shopB.owner).put("/store/ai", { enabled: true }).expect(200);
});

afterAll(async () => {
  const closable = ctx as unknown as { close?: () => Promise<void> };
  if (typeof closable.close === "function") await closable.close();
  else await ctx.app.close();
});

describe("assistant extra", () => {
  it("AC-10: a handoff in one conversation leaves other conversations answered and opens no duplicate case", async () => {
    const c1 = botId();
    const c2 = botId();

    const handoffReply = await say(shopA, c1, "สินค้าเสียหาย ขอคุยกับพนักงาน");
    expect(handoffReply).toContain("ส่งเรื่องให้พนักงาน");

    const takeoverReply = await say(shopA, c1, "ขอคุยกับพนักงานอีกครั้ง");
    expect(takeoverReply).toBeNull();

    const answerReply = await say(shopA, c2, "ร้านจัดส่งวันไหน");
    expect(answerReply).toContain("จันทร์ถึงศุกร์");

    const cases = await as(ctx, shopA.owner).get("/store/support-cases").expect(200);
    const requested = (cases.body.items as SupportCaseItem[]).filter(
      (item) => item.reason === "CUSTOMER_REQUEST",
    );
    expect(requested).toHaveLength(1);
    firstCaseConversationId = requested[0]!.conversationId;
  });

  it("AC-22: switching AI off in store A does not affect store B", async () => {
    await as(ctx, shopA.owner).put("/store/ai", { enabled: false }).expect(200);

    const replyA = await say(shopA, botId(), "ร้านจัดส่งวันไหน");
    expect(replyA).toBeNull();

    const replyB = await say(shopB, botId(), "ร้านจัดส่งวันไหน");
    expect(replyB).toBeTruthy();

    await as(ctx, shopA.owner).put("/store/ai", { enabled: true }).expect(200);
  });

  it("FR-07.02: a manual staff takeover is kept when the handoff case is resolved", async () => {
    const c3 = botId();

    const handoffReply = await say(shopA, c3, "ขอคุยกับพนักงาน");
    expect(handoffReply).toContain("ส่งเรื่องให้พนักงาน");

    const cases = await as(ctx, shopA.owner).get("/store/support-cases").expect(200);
    const target = (cases.body.items as SupportCaseItem[])
      .filter(
        (item) =>
          item.reason === "CUSTOMER_REQUEST" && item.conversationId !== firstCaseConversationId,
      )
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    expect(target).toBeDefined();
    const caseId = target!.id;
    const conversationId = target!.conversationId;

    await as(ctx, shopA.owner)
      .post(`/store/conversations/${conversationId}/takeover`, { takeover: true })
      .expect(200);

    const resolved = await as(ctx, shopA.owner)
      .post(`/store/support-cases/${caseId}/resolve`, { note: "ตรวจแล้ว" })
      .expect(200);
    expect(resolved.body).toEqual({ status: "RESOLVED", aiResumed: false });

    const reply = await say(shopA, c3, "ร้านจัดส่งวันไหน");
    expect(reply).toBeNull();
  });
});
