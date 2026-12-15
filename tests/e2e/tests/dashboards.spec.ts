import { expect, test, type Page } from "@playwright/test";
test.setTimeout(90_000);

async function register(page: Page, email: string, password: string) {
  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
}

test("store dashboard, reports and schedule for owner; staff has no credits", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  const staffEmail = `staff+dash${stamp}@example.test`;

  await register(page, `owner+dash${stamp}@example.test`, password);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านภาพรวม ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // Owner overview with credits clearly marked simulated.
  await expect(page.getByRole("heading", { name: "ยอดขาย" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "เครดิต", exact: true })).toBeVisible();
  await expect(page.getByText("SIMULATED").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "ประสิทธิภาพตามประเภทการทำงาน" })).toBeVisible();
  await page.getByRole("button", { name: "ดูข้อมูล" }).click();
  await expect(page).toHaveURL(/from=.*&to=/);
  await expect(page.getByRole("heading", { name: "ยอดขาย" })).toBeVisible();

  // Generate a report and open it.
  await page.goto("/dashboard/reports");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "สร้างรายงานล่าสุด" }).click();
  await expect(page).toHaveURL(/\/dashboard\/reports\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "ตัวเลขสำคัญ" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ข้อความสรุป" })).toBeVisible();

  // Owner saves the schedule.
  await page.goto("/dashboard/reports");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("link", { name: "เปิดรายงาน" }).first()).toBeVisible();
  await page.getByLabel("เวลาส่ง (HH:MM)").fill("19:30");
  await page.getByLabel("จำนวนส่งสูงสุดต่อรอบ (1-20)").fill("3");
  await page.getByRole("button", { name: "บันทึกตารางเวลา" }).click();
  await expect(page.getByText("บันทึกตารางเวลาแล้ว")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("เวลาส่ง (HH:MM)")).toHaveValue("19:30");
  await expect(page.getByText("ยืนยันตัวตนผ่านการเชื่อมบัญชี LINE ยังไม่พร้อมใช้งาน")).toBeVisible();

  // Invite staff.
  await page.goto("/dashboard/staff");
  await page.getByLabel("อีเมลผู้ได้รับเชิญ").fill(staffEmail);
  await page.getByRole("button", { name: "สร้างลิงก์คำเชิญ" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";
  expect(link).toContain("/invite?token=");

  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  await register(staff, staffEmail, password);
  await expect(staff).toHaveURL(/\/onboarding$/);
  await staff.goto(link);
  await staff.getByRole("button", { name: "ยอมรับคำเชิญ" }).click();
  await expect(staff).toHaveURL(/\/dashboard$/);
  await expect(staff.getByRole("heading", { name: "ยอดขาย" })).toBeVisible();
  await expect(staff.getByText("SIMULATED")).toHaveCount(0);
  await expect(staff.getByRole("heading", { name: "เครดิต", exact: true })).toHaveCount(0);

  // Staff can use reports but sees no schedule management.
  await staff.goto("/dashboard/reports");
  await expect(staff.getByRole("button", { name: "สร้างรายงานล่าสุด" })).toBeVisible();
  await expect(staff.getByRole("button", { name: "บันทึกตารางเวลา" })).toHaveCount(0);
  await ctx.close();
});
