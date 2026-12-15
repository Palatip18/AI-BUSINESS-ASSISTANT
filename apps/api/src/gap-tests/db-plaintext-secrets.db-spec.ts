/**
 * AC-30 / SEC-11 integration test against the real API + PostgreSQL test DB (MOCK LINE, LOCAL object storage).
 * Creates distinctive plaintext secrets (LINE channel secret/access token, account password, invite token,
 * an evidence upload), then reads EVERY table in the test database as text and asserts none of the plaintext
 * secrets/passwords/tokens appear anywhere. Credential rows must hold AES-GCM ciphertext + nonce + tag +
 * key version. Synthetic data only; no live provider is called.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomBytes, randomUUID } from "node:crypto";
import { signLineBody } from "../line/line-signature.js";
import {
  as,
  ORIGIN,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;

const DISTINCT_PASSWORD = `Scan-Passw0rd-${randomUUID()}-!`;
const CHANNEL_SECRET = `ScanChannelSecret${randomBytes(12).toString("hex")}`;
const BOT_USER_ID = `U${randomBytes(16).toString("hex")}`;
const ACCESS_TOKEN = `mock-token:${BOT_USER_ID}`;
const UPLOAD_MARKER = `SYNTHETIC_UPLOAD_BYTES_${randomUUID()}`;

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(UPLOAD_MARKER),
]);

async function tenantRows(
  merchantId: string,
  sql: string,
  params: unknown[] = [],
): Promise<Record<string, unknown>[]> {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    return (await ctx.owner.query(sql, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

beforeAll(async () => {
  ctx = await startApp();
});
afterAll(async () => {
  await ctx.close();
});

describe("AC-30 plaintext secrets never stored in any database table", () => {
  it("stores credentials/user/invite/upload only as protected values and leaks no plaintext into any table", async () => {
    const email = uniqueEmail("secrets-scan");
    const registered = await ctx
      .http()
      .post("/auth/register")
      .set("Origin", ORIGIN)
      .send({ email, password: DISTINCT_PASSWORD })
      .expect(201);
    const rawCookies = registered.headers["set-cookie"] as unknown as string[] | undefined;
    const cookie = rawCookies?.find((c) => c.startsWith("aba_session="))?.split(";")[0];
    expect(cookie).toBeDefined();
    const owner: Session = {
      cookie: cookie!,
      csrf: String(registered.body.csrfToken),
      userId: String(registered.body.user.id),
      email,
    };
    const onboarded = await as(ctx, owner)
      .post("/onboarding", { storeName: "ร้านทดสอบการเข้ารหัส" })
      .expect(201);
    const storeId = String(onboarded.body.store.id);

    // Store settings + a confirmed order so an evidence upload can be recorded (bytes stay in private storage).
    await as(ctx, owner)
      .put("/store/settings", {
        storeName: "ร้านทดสอบการเข้ารหัส",
        holdMinutes: 30,
        salesPolicy: null,
        paymentPolicy: null,
        shippingPolicy: null,
        shippingFeeMinor: 0,
        freeShippingMinSubtotalMinor: null,
        bankInstruction: "บัญชีจำลองสำหรับทดสอบ",
      })
      .expect(200);
    const product = await as(ctx, owner)
      .post("/catalog/products", {
        name: "สินค้าทดสอบการอัปโหลด",
        category: null,
        description: null,
        salesUnit: "ชิ้น",
        variants: [{ sku: `SCAN-${randomUUID().slice(0, 8)}`, label: "มาตรฐาน", priceMinor: 10000, initialStock: 5 }],
      })
      .expect(201);
    const variantId = String(product.body.variants[0].id);
    const customer = await as(ctx, owner)
      .post("/customers", { displayName: "ลูกค้าทดสอบ" })
      .expect(201);
    const draft = await as(ctx, owner)
      .post("/orders", {
        customerId: String(customer.body.id),
        items: [{ variantId, qty: 1 }],
      })
      .expect(201);
    const confirmed = await as(ctx, owner)
      .post(`/orders/${String(draft.body.id)}/confirm`, {
        version: draft.body.version,
        summaryHash: draft.body.quote.summaryHash,
        idempotencyKey: randomUUID(),
      });
    expect([200, 201]).toContain(confirmed.status);
    await ctx
      .http()
      .post(`/orders/${String(draft.body.id)}/evidence`)
      .set("Cookie", owner.cookie)
      .set("Origin", ORIGIN)
      .set("x-csrf-token", owner.csrf)
      .attach("file", PNG, { filename: "synthetic-slip.png", contentType: "image/png" })
      .expect(201);

    // Store staff invitation: the plaintext token is returned once.
    const invitation = await as(ctx, owner)
      .post("/store/invitations", { email: uniqueEmail("secrets-invitee") })
      .expect(201);
    const inviteToken = String(invitation.body.token);
    expect(inviteToken.length).toBeGreaterThanOrEqual(32);

    // Connect and verify a MOCK LINE OA using distinctive credentials.
    const connected = await as(ctx, owner)
      .post("/store/line/credentials", {
        channelSecret: CHANNEL_SECRET,
        channelAccessToken: ACCESS_TOKEN,
        currentPassword: DISTINCT_PASSWORD,
      })
      .expect(201);
    expect(connected.body.status).toBe("PENDING_VERIFICATION");
    const webhookPath = new URL(String(connected.body.webhookUrl)).pathname.replace(/^\/api/, "");
    const raw = Buffer.from(JSON.stringify({ destination: BOT_USER_ID, events: [] }));
    await ctx
      .http()
      .post(webhookPath)
      .set("Content-Type", "application/json")
      .set("x-line-signature", signLineBody(raw, CHANNEL_SECRET))
      .send(raw.toString())
      .expect(200);
    expect((await as(ctx, owner).get("/store/line").expect(200)).body).toMatchObject({
      connected: true,
      status: "ACTIVE",
    });

    // Read EVERY public base table as text in one transaction, with all read contexts enabled so the
    // schema-owner connection can see both store rows and platform rows despite FORCE RLS.
    await ctx.owner.query("BEGIN");
    let scanned: { table: string; rows: number; text: string }[];
    try {
      await ctx.owner.query(
        `SELECT set_config('app.merchant_id', $1, true),
                set_config('app.platform_ops', 'on', true),
                set_config('app.platform_costs', 'on', true),
                set_config('app.platform_billing', 'on', true),
                set_config('app.platform_audit', 'on', true)`,
        [storeId],
      );
      const tableRows = await ctx.owner.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
          ORDER BY table_name`,
      );
      const tables = tableRows.rows.map((r) => String(r.table_name));
      expect(tables.length).toBeGreaterThan(30);
      scanned = [];
      for (const table of tables) {
        if (!/^[A-Za-z0-9_]+$/.test(table)) throw new Error(`unexpected table name ${table}`);
        const result = await ctx.owner.query(`SELECT t::text AS row FROM public."${table}" t`);
        scanned.push({
          table,
          rows: result.rows.length,
          text: result.rows.map((r) => String(r.row)).join("\n"),
        });
      }
    } finally {
      await ctx.owner.query("COMMIT");
    }

    const rowCount = (table: string) => scanned.find((s) => s.table === table)?.rows ?? -1;
    for (const table of [
      "user_accounts",
      "merchant_invites",
      "line_credentials",
      "sales_channels",
      "evidence_files",
      "audit_logs",
    ]) {
      expect(rowCount(table)).toBeGreaterThan(0);
    }

    const plaintexts: [string, string][] = [
      ["channel secret", CHANNEL_SECRET],
      ["channel access token", ACCESS_TOKEN],
      ["account password", DISTINCT_PASSWORD],
      ["invitation token", inviteToken],
      ["upload bytes marker", UPLOAD_MARKER],
    ];
    for (const [label, value] of plaintexts) {
      const hits = scanned.filter((s) => s.text.includes(value)).map((s) => s.table);
      expect({ label, hits }).toEqual({ label, hits: [] });
    }

    // Credential columns hold real AES-256-GCM ciphertext with a 12-byte nonce, 16-byte tag and key version.
    const creds = await tenantRows(
      storeId,
      `SELECT kind, status, ciphertext, nonce, auth_tag, key_version,
              octet_length(ciphertext) AS clen, octet_length(nonce) AS nlen, octet_length(auth_tag) AS tlen
         FROM line_credentials ORDER BY kind`,
    );
    expect(creds).toHaveLength(2);
    const nonces = new Set<string>();
    for (const row of creds) {
      expect(row.status).toBe("ACTIVE");
      expect(row.nlen).toBe(12);
      expect(row.tlen).toBe(16);
      expect(Number(row.clen)).toBeGreaterThan(0);
      expect(String(row.key_version).length).toBeGreaterThan(0);
      expect(String(row.key_version)).toBe(process.env.LINE_CREDENTIAL_ACTIVE_KEY ?? "t1");
      const cipherText = Buffer.from(row.ciphertext as Buffer).toString("utf8");
      expect(cipherText).not.toContain(CHANNEL_SECRET);
      expect(cipherText).not.toContain(ACCESS_TOKEN);
      expect(cipherText).not.toContain("mock-token");
      nonces.add(Buffer.from(row.nonce as Buffer).toString("hex"));
    }
    expect(nonces.size).toBe(2);

    // Password is an Argon2id hash; invitation stores only a digest.
    const accounts = await ctx.owner.query(
      "SELECT password_hash FROM user_accounts WHERE email = $1",
      [email],
    );
    expect(accounts.rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(accounts.rows[0].password_hash).not.toContain(DISTINCT_PASSWORD);
    const invites = await ctx.owner.query(
      "SELECT token_hash FROM merchant_invites WHERE id = $1",
      [String(invitation.body.id)],
    );
    expect(Buffer.from(invites.rows[0].token_hash as Buffer).toString("base64url")).not.toBe(
      inviteToken,
    );
  });
});
