import { expect, test } from "@playwright/test";

test("CSP nonce is fresh per request and scripts carry it", async ({ request }) => {
  const first = await request.get("/login");
  const second = await request.get("/login");

  const firstHeader = first.headers()["content-security-policy"] ?? "";
  const secondHeader = second.headers()["content-security-policy"] ?? "";

  const firstMatch = firstHeader.match(/'nonce-([A-Za-z0-9+/=]+)'/);
  const secondMatch = secondHeader.match(/'nonce-([A-Za-z0-9+/=]+)'/);
  expect(firstMatch).not.toBeNull();
  expect(secondMatch).not.toBeNull();

  const firstNonce = firstMatch![1];
  const secondNonce = secondMatch![1];
  expect(firstNonce).not.toBe(secondNonce);

  const scriptSrc = firstHeader
    .split(";")
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith("script-src"));
  expect(scriptSrc).toBeDefined();
  expect(scriptSrc).not.toContain("unsafe-inline");

  const html = await first.text();
  const scriptTags = html.match(/<script\b[^>]*>/g);
  expect(scriptTags).not.toBeNull();
  expect(scriptTags!.length).toBeGreaterThan(0);
  for (const tag of scriptTags!) {
    expect(tag).toContain(`nonce="${firstNonce}"`);
  }
});

test("an injected inline script without the nonce is blocked", async ({ page }) => {
  const consoleMessages: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => consoleMessages.push(message.text()));
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.route("**/login", async (route) => {
    const res = await route.fetch();
    let body = await res.text();
    body = body.replace("</body>", "<script>window.__injected = true;</script></body>");
    await route.fulfill({ response: res, body });
  });

  await page.goto("/login");

  await expect(page.getByRole("button", { name: "เข้าสู่ระบบ" })).toBeVisible();

  expect(
    await page.evaluate(() => (window as unknown as { __injected?: boolean }).__injected),
  ).toBeUndefined();

  await expect
    .poll(() => [...consoleMessages, ...pageErrors], { timeout: 5000 })
    .toEqual(expect.arrayContaining([expect.stringMatching(/Content Security Policy/i)]));
});

test("the login page still works under the CSP (hydrated)", async ({ page }) => {
  await page.goto("/login");

  await page.getByLabel(/อีเมล/).fill("nobody@example.test");
  await page.getByLabel(/รหัสผ่าน/).fill("wrong-password-123");
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();

  await expect(page.getByRole("alert")).toBeVisible();
});
