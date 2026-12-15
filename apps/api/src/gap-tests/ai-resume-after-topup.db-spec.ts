/**
 * FR-09.06 / AC-24 integration test (real API + PostgreSQL test DB; MOCK LLM, MOCK embeddings, MOCK LINE):
 * a store with AI enabled and zero credit records an inbound signed LINE message without replying and surfaces
 * a credit-blocked reason; a message from before top-up is not replayed; after a simulated top-up a NEW message
 * is answered and charged; and top-up never auto-enables AI when the store toggle is off.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { LLM_PROVIDER, type MockLlmProvider } from "../ai/llm.js";
import { AssistantService } from "../assistant/assistant.service.js";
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

let ctx: TestContext;
let llm: MockLlmProvider;
let lineMock: MockLineClient;
let assistant: AssistantService;

interface Shop {
  owner: Session;
  storeId: string;
  path: string;
  secret: string;
  bot: string;
}
let poor: Shop;
let disabled: Shop;
let knowledgeId: string;
let poorConversationId: string;
let poorCustomer: string;
let preTopupSentCount: number;

const botId = () => `U${randomBytes(16).toString("hex")}`;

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

async function makeShop(name: string, credits: number): Promise<Shop> {
  const { session: owner, storeId } = await ownerWithStore(
    ctx,
    uniqueEmail(name),
    `ร้าน ${name}`,
  );
  await as(ctx, owner)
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

async function topUp(shop: Shop, amountMinor: number) {
  const t = await as(ctx, shop.owner)
    .post("/wallet/topups", {
      mode: "SIMULATED_QR",
      amountMinor,
      idempotencyKey: randomUUID(),
    })
    .expect(201);
  return as(ctx, shop.owner).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(200);
}

beforeAll(async () => {
  ctx = await startApp();
  llm = ctx.app.get(LLM_PROVIDER);
  lineMock = ctx.app.get(LINE_CLIENT);
  assistant = ctx.app.get(AssistantService);

  const po = await register(ctx, uniqueEmail("resume-po"));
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

  // Store with AI enabled but zero credit. Knowledge can be drafted/approved while credit is zero; its
  // embedding index fails until the store is funded (approval still stands).
  poor = await makeShop("resume-poor", 0);
  const k = await as(ctx, poor.owner)
    .post("/store/knowledge", {
      kind: "SHIPPING",
      title: "การจัดส่ง",
      body: "ร้านจัดส่งทุกวันจันทร์ถึงศุกร์ ค่าส่ง 50 บาท ใช้เวลา 2-3 วันทำการ",
    })
    .expect(201);
  knowledgeId = k.body.id as string;
  const approved = await as(ctx, poor.owner)
    .post(`/store/knowledge/${knowledgeId}/approve`)
    .expect(200);
  expect(approved.body).toMatchObject({
    approved: true,
    index: { indexStatus: "FAILED" },
  });
  await as(ctx, poor.owner).put("/store/ai", { enabled: true }).expect(200);

  // Store with AI off (default) and zero credit: top-up must not turn AI on.
  disabled = await makeShop("resume-disabled", 0);
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-09.06 / AC-24 AI resume after simulated top-up", () => {
  it("records an inbound message with AI enabled and zero credit: no reply, credit-blocked reason shown", async () => {
    const customer = botId();
    poorCustomer = customer;
    const calls = llm.calls;
    const sent = lineMock.sent.length;

    const reply = await say(poor, customer, "ร้านจัดส่งวันไหน");
    expect(reply).toBeNull();
    expect(llm.calls).toBe(calls);
    expect(lineMock.sent.length).toBe(sent);
    preTopupSentCount = sent;

    const list = await as(ctx, poor.owner).get("/store/conversations").expect(200);
    expect(list.body.aiEnabled).toBe(true);
    expect(list.body.items).toHaveLength(1);
    poorConversationId = list.body.items[0].id as string;
    expect(list.body.items[0].lastMessage).toMatchObject({
      body: "ร้านจัดส่งวันไหน",
      direction: "INBOUND",
      senderType: "CUSTOMER",
    });

    const detail = await as(ctx, poor.owner)
      .get(`/store/conversations/${poorConversationId}`)
      .expect(200);
    expect(detail.body.messages).toHaveLength(1);
    expect(detail.body.messages[0]).toMatchObject({
      direction: "INBOUND",
      body: "ร้านจัดส่งวันไหน",
    });
    expect(detail.body.runs).toHaveLength(1);
    expect(detail.body.runs[0]).toMatchObject({
      status: "COMPLETED",
      outcome: "POLICY_BLOCKED",
      errorCode: "INSUFFICIENT_CREDITS",
    });

    const dashboard = await as(ctx, poor.owner).get("/store/dashboard").expect(200);
    expect(dashboard.body.activity.aiRunOutcomes.POLICY_BLOCKED).toBeGreaterThanOrEqual(1);
    expect(
      dashboard.body.performance.reasons.some(
        (r: {
          service: string;
          operationType: string;
          outcome: string;
          reasonCode: string;
          operations: number;
        }) =>
          r.service === "OPENAI" &&
          r.operationType === "AI_REPLY" &&
          r.outcome === "POLICY_BLOCKED" &&
          r.reasonCode === "INSUFFICIENT_CREDITS" &&
          r.operations >= 1,
      ),
    ).toBe(true);

    const wallet = await as(ctx, poor.owner).get("/wallet").expect(200);
    expect(wallet.body).toMatchObject({ balanceMinor: 0, availableMinor: 0, aiEnabled: true });
  });

  it("does not replay the pre-top-up message after simulated top-up", async () => {
    const calls = llm.calls;
    const sent = lineMock.sent.length;

    await topUp(poor, 50_000);
    await assistant.idle();

    expect(llm.calls).toBe(calls);
    expect(lineMock.sent.length).toBe(sent);
    expect(sent).toBe(preTopupSentCount);

    const detail = await as(ctx, poor.owner)
      .get(`/store/conversations/${poorConversationId}`)
      .expect(200);
    expect(detail.body.messages).toHaveLength(1);
    expect(detail.body.runs).toHaveLength(1);

    const wallet = await as(ctx, poor.owner).get("/wallet").expect(200);
    expect(wallet.body).toMatchObject({
      balanceMinor: 50_000,
      availableMinor: 50_000,
      aiEnabled: true,
    });
  });

  it("answers a NEW message after top-up and charges credit", async () => {
    const indexed = await as(ctx, poor.owner)
      .post(`/store/knowledge/${knowledgeId}/reindex`)
      .expect(200);
    expect(indexed.body).toMatchObject({ indexStatus: "INDEXED" });
    expect(indexed.body.chunks).toBeGreaterThanOrEqual(1);

    const before = await as(ctx, poor.owner).get("/wallet").expect(200);
    const calls = llm.calls;

    const reply = await say(poor, poorCustomer, "ร้านจัดส่งวันไหนบ้าง ค่าส่งเท่าไร");
    expect(reply).toContain("จันทร์ถึงศุกร์");
    expect(llm.calls).toBeGreaterThan(calls);

    const after = await as(ctx, poor.owner).get("/wallet").expect(200);
    expect(after.body.balanceMinor).toBeLessThan(before.body.balanceMinor);
    expect(after.body.balanceMinor).toBeGreaterThanOrEqual(0);
    expect(after.body.availableMinor).toBeLessThan(before.body.availableMinor);

    const ledger = await as(ctx, poor.owner).get("/wallet/ledger?pageSize=100").expect(200);
    expect(
      ledger.body.items.some(
        (e: { kind: string; balanceDelta: number }) =>
          e.kind === "CHARGE" && e.balanceDelta < 0,
      ),
    ).toBe(true);

    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 86_400_000).toISOString();
    const usage = await as(ctx, poor.owner)
      .get(`/wallet/usage?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .expect(200);
    expect(
      usage.body.items.some(
        (u: { category: string; units: number; chargeMinor: number }) =>
          u.category === "LLM_INPUT_TOKENS" && u.units > 0 && u.chargeMinor > 0,
      ),
    ).toBe(true);

    const detail = await as(ctx, poor.owner)
      .get(`/store/conversations/${poorConversationId}`)
      .expect(200);
    const runs = detail.body.runs as { outcome: string; errorCode: string | null }[];
    expect(runs.length).toBeGreaterThanOrEqual(2);
    expect(runs.some((r) => r.outcome === "ANSWERED" && r.errorCode === null)).toBe(true);
  });

  it("keeps AI disabled when the store toggle is off, even after a funded top-up (no auto-enable)", async () => {
    const before = await as(ctx, disabled.owner).get("/wallet").expect(200);
    expect(before.body).toMatchObject({ balanceMinor: 0, aiEnabled: false });

    await topUp(disabled, 50_000);
    await assistant.idle();

    const wallet = await as(ctx, disabled.owner).get("/wallet").expect(200);
    expect(wallet.body).toMatchObject({
      balanceMinor: 50_000,
      availableMinor: 50_000,
      aiEnabled: false,
    });
    const settings = await as(ctx, disabled.owner).get("/store/settings").expect(200);
    expect(settings.body.aiEnabled).toBe(false);

    const calls = llm.calls;
    const sent = lineMock.sent.length;
    const reply = await say(disabled, botId(), "ร้านจัดส่งวันไหน");
    expect(reply).toBeNull();
    expect(llm.calls).toBe(calls);
    expect(lineMock.sent.length).toBe(sent);

    const list = await as(ctx, disabled.owner).get("/store/conversations").expect(200);
    expect(list.body.aiEnabled).toBe(false);
    expect(list.body.items).toHaveLength(1);
    const detail = await as(ctx, disabled.owner)
      .get(`/store/conversations/${list.body.items[0].id as string}`)
      .expect(200);
    expect(detail.body.messages).toHaveLength(1);
    expect(detail.body.messages[0]).toMatchObject({
      direction: "INBOUND",
      body: "ร้านจัดส่งวันไหน",
    });
    expect(detail.body.runs).toEqual([]);
  });
});
