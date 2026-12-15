import { expect, test } from "@playwright/test";

test("owner tops up simulated credits via QR and settlement is idempotent", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e+wallet${stamp}@example.test`;
  const password = `Synthetic-pass-${stamp}`;

  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านเครดิต ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/dashboard/wallet");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("เครดิตจำลองสำหรับสาธิต ไม่ใช่เงินจริง").first()).toBeVisible();
  const available = page.getByRole("region", { name: "เครดิตใช้ได้" });
  await expect(available).toContainText("0.00");

  await page.getByLabel("วิธีเติมเครดิต").selectOption("SIMULATED_QR");
  await page.getByLabel("จำนวนเงิน (บาท)").fill("100");
  await page.getByRole("button", { name: "สร้างรายการเติมเครดิต" }).click();
  const simulate = page.getByRole("button", { name: /จำลองการสแกนจ่าย/ });
  await expect(simulate).toBeVisible();
  await simulate.click();

  await expect(available).toContainText("100.00");
  await expect(page.getByRole("cell", { name: "เติมเครดิต" })).toHaveCount(1);

  // The settled top-up no longer offers the button; reloading keeps the balance unchanged.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(available).toContainText("100.00");
  await expect(page.getByRole("button", { name: /จำลองการสแกนจ่าย/ })).toHaveCount(0);
});
