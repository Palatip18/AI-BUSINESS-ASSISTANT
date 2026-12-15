import { expect, test } from "@playwright/test";

test("owner manages a product with variants and stock", async ({ page }) => {
  const stamp = Date.now();
  const password = `Synthetic-pass-${stamp}`;

  await page.goto("/register");
  await page.getByLabel("อีเมล").fill(`catalog+${stamp}@example.test`);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านสินค้า ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("link", { name: "สินค้าและสต็อก" }).click();
  await page.getByRole("link", { name: "เพิ่มสินค้า" }).click();
  await page.getByLabel("ชื่อสินค้า", { exact: true }).fill("เสื้อยืด");
  await page.getByLabel("SKU (ตัวเลือกที่ 1)").fill("TEE-RED-M");
  await page.getByLabel("ตัวเลือก ชื่อ=ค่า (ตัวเลือกที่ 1)").fill("สี=แดง, ไซซ์=M");
  await page.getByLabel("ราคา บาท (ตัวเลือกที่ 1)").fill("250");
  await page.getByLabel("สต็อกเริ่มต้น (ตัวเลือกที่ 1)").fill("5");
  await page.getByRole("button", { name: "เพิ่มตัวเลือก" }).click();
  await page.getByLabel("SKU (ตัวเลือกที่ 2)").fill("TEE-BLU-M");
  await page.getByLabel("ตัวเลือก ชื่อ=ค่า (ตัวเลือกที่ 2)").fill("สี=น้ำเงิน, ไซซ์=M");
  await page.getByLabel("ราคา บาท (ตัวเลือกที่ 2)").fill("260");
  await page.getByLabel("สต็อกเริ่มต้น (ตัวเลือกที่ 2)").fill("3");
  await page.getByRole("button", { name: "บันทึกสินค้า" }).click();

  await expect(page.getByRole("heading", { name: "รายละเอียดสินค้า" })).toBeVisible();
  const redRow = page.getByRole("row", { name: /TEE-RED-M/ });
  const blueRow = page.getByRole("row", { name: /TEE-BLU-M/ });
  await expect(redRow.getByRole("cell").nth(3)).toHaveText("5");
  await expect(blueRow.getByRole("cell").nth(3)).toHaveText("3");

  const red = page.getByRole("region", { name: "จัดการ TEE-RED-M" });
  await red.getByLabel("จำนวน (TEE-RED-M)").fill("2");
  await red.getByRole("button", { name: "บันทึกสต็อก TEE-RED-M" }).click();
  await expect(redRow.getByRole("cell").nth(3)).toHaveText("7");

  await red.getByLabel("ประเภท (TEE-RED-M)").selectOption("ADJUSTMENT");
  await red.getByLabel("จำนวน (TEE-RED-M)").fill("-20");
  await red.getByRole("button", { name: "บันทึกสต็อก TEE-RED-M" }).click();
  await expect(red.getByRole("alert")).toHaveText("ปรับสต็อกไม่ได้ เพราะยอดพร้อมขายจะติดลบ");
  await expect(redRow.getByRole("cell").nth(3)).toHaveText("7");

  await red.getByLabel("ราคา บาท (TEE-RED-M)").fill("199");
  await red.getByRole("button", { name: "บันทึกราคา TEE-RED-M" }).click();
  await expect(redRow.getByRole("cell").nth(2)).toHaveText("199.00");

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "เก็บสินค้าถาวร" }).click();
  await expect(page.getByText("สินค้านี้ถูกเก็บถาวรแล้ว")).toBeVisible();

  await page.goto("/dashboard/products");
  await expect(page.getByRole("link", { name: "เสื้อยืด" })).toHaveCount(0);
  await page.getByLabel("สถานะ").selectOption("ARCHIVED");
  await page.getByRole("button", { name: "ค้นหา" }).click();
  await expect(page.getByRole("link", { name: "เสื้อยืด" })).toBeVisible();
});
