import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

test.setTimeout(240_000);

const PAGES = [
  { path: "/dashboard", name: "dashboard home" },
  { path: "/dashboard/inbox", name: "inbox" },
  { path: "/dashboard/products", name: "products" },
  { path: "/dashboard/orders", name: "orders" },
  { path: "/dashboard/reports", name: "reports" },
  { path: "/dashboard/wallet", name: "wallet" },
] as const;

const VIEWPORTS = [
  { width: 1440, height: 900, name: "desktop-1440x900" },
  { width: 390, height: 844, name: "mobile-390x844" },
] as const;

async function registerAndCreateStore(page: Page, stamp: number, password: string) {
  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("อีเมล").fill(`a11y+${stamp}@example.test`);
  await page.getByLabel("รหัสผ่าน (12–128 ตัวอักษร)").fill(password);
  await page.getByLabel("ยืนยันรหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "สมัครสมาชิก" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("ชื่อร้าน").fill(`ร้านตรวจสอบ ${stamp}`);
  await page.getByRole("button", { name: "สร้างร้าน" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.waitForLoadState("networkidle");
}

for (const viewport of VIEWPORTS) {
  test(`NFR-01 responsive overflow and WCAG A/AA axe at ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    const stamp = Date.now() + Math.floor(Math.random() * 1000);
    const password = `Synthetic-pass-${stamp}`;
    await registerAndCreateStore(page, stamp, password);

    await page.setViewportSize({ width: viewport.width, height: viewport.height });

    for (const target of PAGES) {
      await page.goto(target.path);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main")).toBeVisible();

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect
        .soft(
          overflow.scrollWidth <= overflow.innerWidth,
          `${target.name} at ${viewport.name}: horizontal overflow ` +
            `(scrollWidth ${overflow.scrollWidth} > innerWidth ${overflow.innerWidth})`,
        )
        .toBe(true);

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      const seriousOrCritical = results.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
        }));

      if (seriousOrCritical.length > 0) {
        await testInfo.attach(`axe-${target.name}-${viewport.name}.json`, {
          body: JSON.stringify(seriousOrCritical, null, 2),
          contentType: "application/json",
        });
        console.log(
          `AXE serious/critical on ${target.name} at ${viewport.name}:`,
          JSON.stringify(seriousOrCritical, null, 2),
        );
      }
      expect
        .soft(
          seriousOrCritical,
          `${target.name} at ${viewport.name}: serious/critical axe violations`,
        )
        .toEqual([]);
    }
  });
}
