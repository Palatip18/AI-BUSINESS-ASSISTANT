import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, email: string, password: string) {
  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
}

test("owner creates knowledge draft, approve without credits fails to index; staff is read-only", async ({
  page,
  browser,
}) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;
  const staffEmail = `kstaff+${stamp}@example.test`;
  const title = `นโยบายคืนสินค้า ${stamp}`;

  await register(page, `kowner+${stamp}@example.test`, password);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านความรู้ ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("link", { name: "ฐานความรู้" }).click();
  await expect(page).toHaveURL(/\/dashboard\/knowledge$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("mock-embedding-banner")).toBeVisible();

  await page.getByLabel("หัวข้อ").fill(title);
  await page.getByLabel("เนื้อหา").fill("คืนสินค้าได้ภายใน 7 วัน <b>ไม่ใช่ HTML</b>");
  await page.getByRole("button", { name: "บันทึกเป็นฉบับร่าง" }).click();
  await expect(page).toHaveURL(/\/dashboard\/knowledge\/[^/]+$/);
  await expect(page.getByTestId("status-badge")).toHaveText("ฉบับร่าง");
  await expect(page.getByTestId("knowledge-body")).toContainText("<b>ไม่ใช่ HTML</b>");
  const detailUrl = page.url();

  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "อนุมัติ", exact: true }).click();
  await expect(page.getByText("ทำดัชนีไม่สำเร็จ").first()).toBeVisible();
  await expect(page.getByTestId("index-badge")).toHaveText("ทำดัชนีไม่สำเร็จ");
  await expect(page.getByRole("button", { name: "ทำดัชนีใหม่" })).toBeVisible();

  await page.goto("/dashboard/knowledge");
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("คำค้นหา").fill("คืนสินค้า");
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await expect(
    page
      .getByRole("alert")
      // No published rate (fresh DB) or no credits (rate already published by other suites): both refuse.
      .filter({ hasText: /ยังไม่มีอัตราค่าบริการ embedding|เครดิตไม่เพียงพอ/ }),
  ).toBeVisible();

  // Staff joins and sees read-only pages.
  await page.goto("/dashboard/staff");
  await page.getByLabel("อีเมลผู้ได้รับเชิญ").fill(staffEmail);
  await page.getByRole("button", { name: "สร้างลิงก์คำเชิญ" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";
  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  await register(staff, staffEmail, password);
  await expect(staff).toHaveURL(/\/onboarding$/);
  await staff.goto(link);
  await staff.getByRole("button", { name: "ยอมรับคำเชิญ" }).click();
  await expect(staff).toHaveURL(/\/dashboard$/);

  await staff.goto("/dashboard/knowledge");
  await expect(staff.getByRole("link", { name: title })).toBeVisible();
  await expect(staff.getByRole("button", { name: "บันทึกเป็นฉบับร่าง" })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "อัปโหลด" })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "ค้นหา" })).toBeVisible();
  await staff.goto(detailUrl);
  await expect(staff.getByTestId("knowledge-body")).toContainText("คืนสินค้าได้ภายใน 7 วัน");
  await expect(staff.getByRole("button", { name: "ทำดัชนีใหม่" })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "เก็บถาวร" })).toHaveCount(0);
  await ctx.close();
});
