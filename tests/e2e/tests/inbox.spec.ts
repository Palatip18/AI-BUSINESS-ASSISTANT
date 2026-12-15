import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, email: string, password: string) {
  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
}

async function createStore(page: Page, email: string, password: string, name: string) {
  await register(page, email, password);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(name);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function joinAsStaff(owner: Page, staff: Page, email: string, password: string) {
  await owner.goto("/dashboard/staff");
  await owner.getByLabel("อีเมลผู้ได้รับเชิญ").fill(email);
  await owner.getByRole("button", { name: "สร้างลิงก์คำเชิญ" }).click();
  const link = (await owner.getByTestId("invite-link").textContent())?.trim() ?? "";
  await register(staff, email, password);
  await expect(staff).toHaveURL(/\/onboarding$/);
  await staff.goto(link);
  await staff.getByRole("button", { name: "ยอมรับคำเชิญ" }).click();
  await expect(staff).toHaveURL(/\/dashboard$/);
}

test("owner toggles AI, staff sees status read-only, empty inbox and cases render", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  const staffEmail = `istaff+${stamp}@example.test`;
  await createStore(page, `iowner+${stamp}@example.test`, password, `ร้านกล่องข้อความ ${stamp}`);

  await page.getByRole("link", { name: "กล่องข้อความ" }).click();
  await expect(page).toHaveURL(/\/dashboard\/inbox$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("inbox-empty")).toBeVisible();
  await expect(page.getByTestId("ai-status")).toHaveText("AI ปิดอยู่");
  await expect(page.getByText("AI ปิดอยู่โดยค่าเริ่มต้น")).toBeVisible();

  await page.getByRole("button", { name: "เปิด AI" }).click();
  await expect(page.getByTestId("ai-status")).toHaveText("AI เปิดอยู่");
  await expect(page.getByRole("button", { name: "ปิด AI" })).toBeVisible();
  await page.getByRole("button", { name: "ปิด AI" }).click();
  await expect(page.getByTestId("ai-status")).toHaveText("AI ปิดอยู่");
  await page.getByRole("button", { name: "เปิด AI" }).click();
  await expect(page.getByTestId("ai-status")).toHaveText("AI เปิดอยู่");

  await page.getByRole("link", { name: "กลับ" }).click();
  await page.getByRole("link", { name: "เคสลูกค้า" }).click();
  await expect(page).toHaveURL(/\/dashboard\/cases$/);
  await expect(page.getByTestId("cases-open-empty")).toBeVisible();
  await expect(page.getByTestId("cases-resolved-empty")).toBeVisible();

  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  await joinAsStaff(page, staff, staffEmail, password);
  await staff.goto("/dashboard/inbox");
  await expect(staff.getByTestId("ai-status")).toHaveText("AI เปิดอยู่");
  await expect(staff.getByRole("button", { name: "ปิด AI" })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "เปิด AI" })).toHaveCount(0);
  await staff.goto("/dashboard/cases");
  await expect(staff.getByTestId("cases-open-empty")).toBeVisible();
  await ctx.close();
});

test("thread view, takeover and staff reply via a MOCK LINE webhook", async ({ page }) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  await createStore(page, `ithread+${stamp}@example.test`, password, `ร้านเธรด ${stamp}`);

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

  async function send(body: object) {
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
  await send({ destination: bot, events: [] });
  const eventId = randomUUID();
  await send({
    destination: bot,
    events: [
      {
        type: "message",
        webhookEventId: eventId,
        timestamp: Date.now(),
        deliveryContext: { isRedelivery: false },
        source: { type: "user", userId: `U${randomBytes(16).toString("hex")}` },
        replyToken: `rt-${eventId}`,
        message: { id: `m-${eventId}`, type: "text", text: "สวัสดี <b>ไม่ใช่ HTML</b>" },
      },
    ],
  });

  await page.goto("/dashboard/inbox");
  await expect(page.getByTestId("conversation-item")).toHaveCount(1);
  await page.getByTestId("conversation-item").getByRole("link").click();
  await expect(page).toHaveURL(/\/dashboard\/inbox\/[^/]+$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("message-body").first()).toContainText("<b>ไม่ใช่ HTML</b>");
  await expect(page.getByTestId("sender-label").first()).toHaveText("ลูกค้า");
  await expect(page.getByTestId("no-open-cases")).toBeVisible();
  await expect(page.getByRole("heading", { name: "ประวัติการทำงานของ AI" })).toBeVisible();

  await page.getByRole("button", { name: "รับช่วงตอบเอง" }).click();
  await expect(page.getByTestId("takeover-state")).toContainText("พนักงานรับช่วงอยู่");
  await expect(page.getByRole("button", { name: "คืนให้ AI ตอบ" })).toBeVisible();

  await page.getByLabel("ข้อความตอบกลับลูกค้า").fill("ขอบคุณที่ติดต่อค่ะ");
  await page.getByRole("button", { name: "ส่งข้อความ" }).click();
  await expect(page.getByTestId("message-body").filter({ hasText: "ขอบคุณที่ติดต่อค่ะ" })).toBeVisible();
  await expect(page.getByTestId("sender-label").filter({ hasText: "พนักงาน" })).toBeVisible();

  await page.goto("/dashboard/inbox");
  await expect(page.getByTestId("takeover-badge")).toBeVisible();
});
