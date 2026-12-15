import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

async function register(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
}

async function grant(email: string, role: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  try {
    await client.connect();
    if (role === "PLATFORM_OWNER") {
      await client.query(
        "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
      );
    }
    await client.query(
      "INSERT INTO platform_roles (user_id, role) SELECT id, $2 FROM user_accounts WHERE email = $1",
      [email, role],
    );
  } finally {
    await client.end();
  }
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(email);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  // Wait until the session is established before navigating on.
  await expect(page).not.toHaveURL(/\/login$/);
}

async function logoutOrClearCookies(page: Page): Promise<void> {
  const logout = page.getByRole("button", { name: "ออกจากระบบ" });
  if (await logout.isVisible()) {
    await logout.click();
  } else {
    await page.context().clearCookies();
  }
}

test("platform owner sees the platform dashboard with health and costs (FR-08.10/13)", async ({
  page,
}) => {
  const stamp = Date.now();
  const email = `e2e-po+${stamp}@example.test`;
  const password = `Synthetic-pass-${stamp}`;

  await register(page, email, password);
  await grant(email, "PLATFORM_OWNER");
  await logoutOrClearCookies(page);
  await login(page, email, password);
  await page.goto("/platform");

  await expect(page.getByRole("heading", { name: "ภาพรวมแพลตฟอร์ม" })).toBeVisible();
  await expect(page.getByTestId("health-grid").locator("li")).toHaveCount(9);
  await expect(page.getByRole("heading", { name: "ต้นทุนบริการ" })).toBeVisible();
});

test("platform staff sees operations but no costs", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e-ps+${stamp}@example.test`;
  const password = `Synthetic-pass-${stamp}`;

  await register(page, email, password);
  await grant(email, "PLATFORM_STAFF");
  await logoutOrClearCookies(page);
  await login(page, email, password);
  await page.goto("/platform");

  await expect(page.getByRole("heading", { name: "ภาพรวมแพลตฟอร์ม" })).toBeVisible();
  await expect(page.getByTestId("health-grid").locator("li")).toHaveCount(9);
  await expect(page.getByRole("heading", { name: "ต้นทุนบริการ" })).toHaveCount(0);
});

test("a store owner cannot open the platform dashboard", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e-so+${stamp}@example.test`;
  const password = `Synthetic-pass-${stamp}`;

  await register(page, email, password);
  await page.goto("/platform");

  await expect(page.getByRole("heading", { name: "ภาพรวมแพลตฟอร์ม" })).toHaveCount(0);
});
