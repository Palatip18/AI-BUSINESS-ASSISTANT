import { expect, test } from "@playwright/test";

test("owner connects LINE OA in MOCK mode", async ({ page }) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(`line+${stamp}@example.test`);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านไลน์ ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("link", { name: "LINE OA" }).click();
  await expect(page).toHaveURL(/\/dashboard\/line$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("โหมดทดสอบ (MOCK)")).toBeVisible();
  await expect(page.getByTestId("line-status")).toHaveText("ยังไม่เชื่อมต่อ");

  await page.getByLabel("Channel Secret").fill("0123456789abcdef0123456789abcdef");
  await page
    .getByLabel("Channel Access Token")
    .fill("mock-token:U0123456789abcdef0123456789abcdef"); // gitleaks:allow -- synthetic token parsed only by MockLineClient
  await page.getByLabel("รหัสผ่านปัจจุบัน", { exact: true }).fill(password);
  await page.getByRole("button", { name: "เชื่อมต่อ/เปลี่ยนข้อมูลเชื่อมต่อ" }).click();

  await expect(page.getByTestId("line-status")).toHaveText("รอยืนยัน Webhook");
  await expect(page.getByTestId("webhook-url")).toContainText("http");
  await expect(page.getByLabel("Channel Secret")).toHaveValue("");
  await expect(page.getByLabel("Channel Access Token")).toHaveValue("");
  await expect(page.getByLabel("รหัสผ่านปัจจุบัน", { exact: true })).toHaveValue("");
});
