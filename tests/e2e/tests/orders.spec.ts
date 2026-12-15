import { expect, test } from "@playwright/test";

// 1x1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("owner runs an order from draft to completed", async ({ page }) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;

  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(`orders+${stamp}@example.test`);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านออเดอร์ ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // Shipping fee 50 baht.
  await page.goto("/dashboard/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("ค่าจัดส่ง (บาท)").fill("50");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "บันทึกแล้ว" })).toBeVisible();

  // Product CUP-01, 100 baht, stock 2.
  await page.goto("/dashboard/products/new");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("ชื่อสินค้า", { exact: true }).fill("แก้วทดสอบ");
  await page.getByLabel("SKU (ตัวเลือกที่ 1)").fill("CUP-01");
  await page.getByLabel("ราคา บาท (ตัวเลือกที่ 1)").fill("100");
  await page.getByLabel("สต็อกเริ่มต้น (ตัวเลือกที่ 1)").fill("2");
  await page.getByRole("button", { name: "บันทึกสินค้า" }).click();
  await expect(page.getByRole("heading", { name: "รายละเอียดสินค้า" })).toBeVisible();
  const productUrl = page.url();

  // Customer + order.
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "คำสั่งซื้อ" }).click();
  await page.getByRole("link", { name: "สร้างคำสั่งซื้อ" }).click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("ชื่อลูกค้าใหม่").fill("ลูกค้าทดสอบ");
  await page.getByRole("button", { name: "เพิ่มลูกค้า" }).click();
  await expect(page.getByText("ลูกค้าที่เลือก:")).toContainText("ลูกค้าทดสอบ");
  await page.getByLabel("ค้นหาสินค้า").fill("CUP-01");
  await page.getByRole("button", { name: "ค้นหาสินค้า" }).click();
  await page.getByRole("button", { name: "เพิ่ม CUP-01" }).click();
  await page.getByLabel("จำนวน (CUP-01)").fill("2");
  await page.getByRole("button", { name: "สร้างร่างคำสั่งซื้อ" }).click();

  await expect(page.getByRole("heading", { name: "รายละเอียดคำสั่งซื้อ" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("region", { name: "สรุปราคา" })).toContainText("250.00");
  await page.getByRole("button", { name: "ยืนยันคำสั่งซื้อ (จองสินค้า)" }).click();
  const summary = page.getByRole("region", { name: "สรุป", exact: true });
  await expect(summary).toContainText("จองแล้ว รอชำระ");

  // Stock is reserved.
  const orderUrl = page.url();
  await page.goto(productUrl);
  await expect(
    page
      .getByRole("row", { name: /CUP-01/ })
      .getByRole("cell")
      .nth(3),
  ).toHaveText("0");
  await page.goto(orderUrl);
  await page.waitForLoadState("networkidle");

  // Evidence upload, then owner verification.
  await page
    .getByLabel(/ไฟล์หลักฐานการชำระเงิน/)
    .setInputFiles({ name: "slip.png", mimeType: "image/png", buffer: PNG });
  await page.getByRole("button", { name: "อัปโหลดหลักฐาน" }).click();
  await expect(page.getByRole("link", { name: "ดูหลักฐานการชำระเงิน" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("ยอดเงินที่เข้าบัญชี (บาท)").fill("250");
  await page.getByLabel("เลขอ้างอิงรายการธนาคาร").fill(`REF-${stamp}`);
  await page.getByRole("button", { name: "บันทึกผลการตรวจสอบ" }).click();
  await expect(summary).toContainText("ชำระแล้ว รอที่อยู่");

  // Address, then ship and complete.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("ชื่อผู้รับ").fill("ผู้รับทดสอบ");
  await page.getByLabel("เบอร์โทรผู้รับ").fill("0812345678");
  await page.getByLabel("ที่อยู่", { exact: true }).fill("99/9 ถนนทดสอบ เขตทดสอบ กรุงเทพฯ 10100");
  await page.getByRole("button", { name: "บันทึกที่อยู่" }).click();
  await expect(summary).toContainText("พร้อมส่ง");

  await page.waitForLoadState("networkidle");
  await page.getByLabel("ขนส่ง").fill("ไปรษณีย์ไทย");
  await page.getByLabel("เลขพัสดุ").fill(`TH${stamp}`);
  await page.getByRole("button", { name: "บันทึกการจัดส่ง" }).click();
  await expect(summary).toContainText("ส่งแล้ว");

  await page.getByRole("button", { name: "ปิดงานสำเร็จ" }).click();
  await expect(summary).toContainText("สำเร็จ");
});
