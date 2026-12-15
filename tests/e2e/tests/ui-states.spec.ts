import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

test.setTimeout(120_000);

async function register(page: Page, email: string, password: string) {
  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
}

async function createStore(page: Page, stamp: number, password: string) {
  await register(page, `uistate+${stamp}@example.test`, password);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านสถานะ ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.waitForLoadState("networkidle");
}

async function withTenantDb<T>(
  storeId: string,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.merchant_id', $1, true)", [storeId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    await client.end();
  }
}

async function apiSession(page: Page) {
  const res = await page.request.get("/api/auth/session");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    csrfToken: string;
    store: { id: string; name: string; role: string };
  };
  return body;
}

test("FR-08.02: fresh store shows empty states for conversations, orders and reports", async ({
  page,
}) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  await createStore(page, stamp, password);

  await page.goto("/dashboard/inbox");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("inbox-empty")).toHaveText("ยังไม่มีการสนทนา");

  await page.goto("/dashboard/orders");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("ไม่พบคำสั่งซื้อ")).toBeVisible();

  await page.goto("/dashboard/reports");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("ยังไม่มีรายงาน")).toBeVisible();
});

test("FR-03.03 UI: inbox filter form filters by takeover, openCase and customer name q", async ({
  page,
}) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  await createStore(page, stamp, password);

  // Connect a MOCK LINE OA so signed synthetic webhooks can create conversations.
  const bot = `U${randomBytes(16).toString("hex")}`;
  const secret = randomBytes(16).toString("hex");
  await page.goto("/dashboard/line");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Channel Secret").fill(secret);
  await page.getByLabel("Channel Access Token").fill(`mock-token:${bot}`);
  await page.getByLabel("รหัสผ่านปัจจุบัน", { exact: true }).fill(password);
  await page.getByRole("button", { name: "เชื่อมต่อ/เปลี่ยนข้อมูลเชื่อมต่อ" }).click();
  const webhookUrl = ((await page.getByTestId("webhook-url").textContent()) ?? "").trim();
  expect(webhookUrl).toContain("http");

  async function sendWebhook(body: object) {
    const raw = JSON.stringify(body);
    const res = await page.request.post(webhookUrl, {
      headers: {
        "Content-Type": "application/json",
        "x-line-signature": createHmac("sha256", secret).update(raw).digest("base64"),
      },
      data: raw,
    });
    expect(res.status()).toBe(200);
  }
  await sendWebhook({ destination: bot, events: [] });

  async function say(userId: string, text: string) {
    const eventId = randomUUID();
    await sendWebhook({
      destination: bot,
      events: [
        {
          type: "message",
          webhookEventId: eventId,
          timestamp: Date.now(),
          deliveryContext: { isRedelivery: false },
          source: { type: "user", userId },
          replyToken: `rt-${eventId}`,
          message: { id: `m-${eventId}`, type: "text", text },
        },
      ],
    });
  }

  await say(`U${randomBytes(16).toString("hex")}`, "plain-message");
  await say(`U${randomBytes(16).toString("hex")}`, "takeover-message");
  await say(`U${randomBytes(16).toString("hex")}`, "case-message");

  const session = await apiSession(page);
  const origin = new URL(page.url()).origin;
  const csrf = session.csrfToken;

  const listRes = await page.request.get("/api/store/conversations?pageSize=100");
  expect(listRes.status()).toBe(200);
  const list = (await listRes.json()) as {
    items: {
      id: string;
      customer: { id: string; displayName: string | null };
      lastMessage: { body: string } | null;
    }[];
  };
  const byMessage = (text: string) => {
    const item = list.items.find((i) => i.lastMessage?.body === text);
    expect(item, `conversation for ${text}`).toBeTruthy();
    return item!;
  };
  const plain = byMessage("plain-message");
  const takeover = byMessage("takeover-message");
  const openCase = byMessage("case-message");

  await withTenantDb(session.store.id, async (client) => {
    await client.query("UPDATE customers SET display_name = $1 WHERE id = $2", [
      "Somchai Plain",
      plain.customer.id,
    ]);
    await client.query("UPDATE customers SET display_name = $1 WHERE id = $2", [
      "Alice Takeover",
      takeover.customer.id,
    ]);
    await client.query("UPDATE customers SET display_name = $1 WHERE id = $2", [
      "Bob Case",
      openCase.customer.id,
    ]);
  });

  const takeoverRes = await page.request.post(
    `/api/store/conversations/${takeover.id}/takeover`,
    {
      headers: { Origin: origin, "x-csrf-token": csrf },
      data: { takeover: true },
    },
  );
  expect(takeoverRes.status()).toBe(200);

  const caseRes = await page.request.post("/api/store/support-cases", {
    headers: { Origin: origin, "x-csrf-token": csrf },
    data: {
      customerId: openCase.customer.id,
      conversationId: openCase.id,
      orderId: null,
      category: "COMPLAINT",
      reason: "สินค้ามีปัญหา",
      customerReported: "สินค้ามีปัญหา",
      verifiedSummary: null,
    },
  });
  expect(caseRes.status()).toBe(201);

  await page.goto("/dashboard/inbox");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("conversation-item")).toHaveCount(3);

  // Filter by takeover.
  await page.getByLabel("แสดง").selectOption("takeover");
  await page.getByRole("button", { name: "กรอง" }).click();
  await expect(page).toHaveURL(/filter=takeover/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("conversation-item")).toHaveCount(1);
  await expect(page.getByTestId("conversation-item")).toContainText("Alice Takeover");

  // Filter by open case.
  await page.getByLabel("แสดง").selectOption("openCase");
  await page.getByRole("button", { name: "กรอง" }).click();
  await expect(page).toHaveURL(/filter=openCase/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("conversation-item")).toHaveCount(1);
  await expect(page.getByTestId("conversation-item")).toContainText("Bob Case");

  // Filter by customer name search, case-insensitive.
  await page.getByLabel("แสดง").selectOption("all");
  await page.getByLabel("ค้นหาชื่อลูกค้า").fill("sOmChAi");
  await page.getByRole("button", { name: "กรอง" }).click();
  await expect(page).toHaveURL(/q=sOmChAi/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("conversation-item")).toHaveCount(1);
  await expect(page.getByTestId("conversation-item")).toContainText("Somchai Plain");
});

test("FR-08.01: dashboard drill-down links navigate to target pages", async ({ page }) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  await createStore(page, stamp, password);

  const drilldowns = [
    {
      stat: "ยอดค้างชำระ",
      url: /\/dashboard\/orders\?state=RESERVED_WAITING_PAYMENT$/,
      heading: "คำสั่งซื้อ",
    },
    {
      stat: "ตัวเลือกสินค้าที่เปิดขาย",
      url: /\/dashboard\/products$/,
      heading: "สินค้าและสต็อก",
    },
    {
      stat: "เคสที่เปิดอยู่",
      url: /\/dashboard\/cases$/,
      heading: "เคสลูกค้า",
    },
    {
      stat: "แชตที่พนักงานรับช่วง",
      url: /\/dashboard\/inbox$/,
      heading: "กล่องข้อความ LINE",
    },
    {
      stat: "พร้อมส่ง",
      url: /\/dashboard\/orders\?state=READY_TO_SHIP$/,
      heading: "คำสั่งซื้อ",
    },
    {
      stat: "เครดิตใช้ได้",
      url: /\/dashboard\/wallet$/,
      heading: "เครดิต",
    },
  ] as const;

  for (const d of drilldowns) {
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    await page
      .getByRole("region", { name: d.stat, exact: true })
      .getByRole("link", { name: "ดูรายละเอียด" })
      .click();
    await expect(page).toHaveURL(d.url);
    await expect(page.getByRole("heading", { level: 1, name: d.heading, exact: true })).toBeVisible();
  }
});

test("NFR-05/BFF error state: forced 500 on a BFF call shows the error message", async ({
  page,
}) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  await createStore(page, stamp, password);

  await page.goto("/dashboard/inbox");
  await page.waitForLoadState("networkidle");

  await page.route("**/api/store/ai", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ statusCode: 500, message: "forced failure" }),
    }),
  );

  await page.getByRole("button", { name: "เปิด AI" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "เกิดข้อผิดพลาด กรุณาลองใหม่" }),
  ).toBeVisible();
});
