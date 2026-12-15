import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, email: string, password: string, next?: string) {
  await page.goto(next ? `/register?next=${encodeURIComponent(next)}` : "/register");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
}

test("owner invites staff, staff joins, owner revokes", async ({ page, browser }) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  const storeName = `ร้านพนักงาน ${stamp}`;
  const staffEmail = `staff+${stamp}@example.test`;

  await register(page, `owner+${stamp}@example.test`, password);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(storeName);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("link", { name: "ตั้งค่าร้าน" }).click();
  await page.getByLabel("ค่าจัดส่ง (บาท)").fill("50");
  await page.getByRole("button", { name: "บันทึก" }).click();
  await expect(page.getByText("บันทึกแล้ว")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("ค่าจัดส่ง (บาท)")).toHaveValue("50.00");

  await page.goto("/dashboard/staff");
  await page.getByLabel("อีเมลผู้ได้รับเชิญ").fill(staffEmail);
  await page.getByRole("button", { name: "สร้างลิงก์คำเชิญ" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";
  expect(link).toContain("/invite?token=");

  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await register(staff, staffEmail, password);
  await expect(staff).toHaveURL(/\/onboarding$/);
  await staff.goto(link);
  await staff.getByRole("button", { name: "ยอมรับคำเชิญ" }).click();
  await expect(staff).toHaveURL(/\/dashboard$/);
  await expect(staff.getByRole("heading", { name: storeName })).toBeVisible();
  await expect(staff.getByText("บทบาท: พนักงานร้าน")).toBeVisible();
  await expect(staff.getByRole("link", { name: "พนักงาน" })).toHaveCount(0);
  await expect(staff.getByRole("link", { name: "ประวัติความปลอดภัย" })).toHaveCount(0);

  page.once("dialog", (d) => d.accept());
  await page.goto("/dashboard/staff");
  await page.getByRole("button", { name: `ถอดสิทธิ์ ${staffEmail}` }).click();
  await expect(page.getByText("ถูกถอดสิทธิ์")).toBeVisible();

  // Revocation also ends the staff account's sessions (session version bump): back to login.
  await staff.goto("/dashboard");
  await expect(staff).toHaveURL(/\/login$/);
  await staff.waitForLoadState("networkidle"); // wait for hydration before using the form
  // After signing in again the account has no store (history kept, access gone).
  await staff.getByLabel("อีเมล").fill(staffEmail);
  await staff.getByLabel("รหัสผ่าน").fill(password);
  await staff.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await expect(staff).toHaveURL(/\/onboarding$/);
  await staffCtx.close();
});
