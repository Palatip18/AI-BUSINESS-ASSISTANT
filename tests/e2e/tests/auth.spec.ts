import { expect, test } from "@playwright/test";

test("register, onboard, logout and log back in", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e+${stamp}@example.test`;
  const password = `Synthetic-pass-${stamp}`;
  const storeName = `ร้านทดสอบ ${stamp}`;

  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();

  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(storeName);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: storeName })).toBeVisible();

  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await page.waitForLoadState("networkidle"); // hydration before using the form

  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: storeName })).toBeVisible();
});
