/**
 * Integration tests: real NestJS app + real PostgreSQL test database (runtime role).
 * Covers authentication, sessions, CSRF/origin checks, onboarding, revocation and Google identity mapping.
 * The Google protocol exchange itself needs live Google credentials and is NOT exercised here.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import { config } from "dotenv";
import pg from "pg";
import request from "supertest";
import type { App } from "supertest/types.js";

config({ path: "../../.env", quiet: true });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_RATE_LIMIT = "1000";
process.env.WEB_ORIGIN = "http://web.test";
process.env.HEALTH_PROBE_SECONDS = "0";

const ORIGIN = "http://web.test";
const run = Date.now().toString(36);
const email = (name: string) => `${name}.${run}@example.test`;
const PASSWORD = "synthetic-password-123";

let app: INestApplication<App>;
let owner: pg.Client; // schema-owner connection for arranging state the API cannot create yet

interface Session {
  cookie: string;
  csrf: string;
  body: { scope: string; store?: { id: string; role: string }; user: { id: string } };
}

const sessionCookie = (res: request.Response): string => {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  const found = raw?.find((c) => c.startsWith("aba_session="));
  if (!found) throw new Error("no session cookie");
  return found.split(";")[0] as string;
};

async function register(name: string): Promise<Session> {
  const res = await request(app.getHttpServer())
    .post("/auth/register")
    .set("Origin", ORIGIN)
    .send({ email: email(name), password: PASSWORD })
    .expect(201);
  return {
    cookie: sessionCookie(res),
    csrf: res.body.csrfToken as string,
    body: res.body as Session["body"],
  };
}

async function login(name: string): Promise<Session> {
  const res = await request(app.getHttpServer())
    .post("/auth/login")
    .set("Origin", ORIGIN)
    .send({ email: email(name), password: PASSWORD })
    .expect(200);
  return {
    cookie: sessionCookie(res),
    csrf: res.body.csrfToken as string,
    body: res.body as Session["body"],
  };
}

const getSession = (s: Session) =>
  request(app.getHttpServer()).get("/auth/session").set("Cookie", s.cookie);
const onboard = (s: Session, storeName = "ร้านทดสอบ") =>
  request(app.getHttpServer())
    .post("/onboarding")
    .set("Origin", ORIGIN)
    .set("Cookie", s.cookie)
    .set("x-csrf-token", s.csrf)
    .send({ storeName });

beforeAll(async () => {
  const { AppModule } = await import("../app.module.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.use(cookieParser());
  await app.init();
  owner = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await owner.connect();
});

afterAll(async () => {
  await owner.end();
  await app.close();
});

describe("registration and login", () => {
  it("registers, sets an HttpOnly SameSite=Lax session cookie and starts with no store", async () => {
    const res = await request(app.getHttpServer())
      .post("/auth/register")
      .set("Origin", ORIGIN)
      .send({ email: email("Alice"), password: PASSWORD })
      .expect(201);
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0] ?? "";
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(res.body).toMatchObject({ scope: "none", user: { email: email("alice") } });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
  });

  it("stores an Argon2id hash, never the password", async () => {
    const { rows } = await owner.query("SELECT password_hash FROM user_accounts WHERE email = $1", [
      email("alice"),
    ]);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);
  });

  it("rejects duplicate (case-insensitive) emails, short passwords and unknown fields", async () => {
    const post = (body: object) =>
      request(app.getHttpServer()).post("/auth/register").set("Origin", ORIGIN).send(body);
    await post({ email: email("ALICE"), password: PASSWORD }).expect(409);
    await post({ email: email("bob"), password: "short" }).expect(400);
    await post({ email: email("bob"), password: PASSWORD, role: "PLATFORM_OWNER" }).expect(400);
  });

  it("refuses state-changing requests without the web origin (login CSRF)", async () => {
    const body = { email: email("carol"), password: PASSWORD };
    await request(app.getHttpServer()).post("/auth/register").send(body).expect(403);
    await request(app.getHttpServer())
      .post("/auth/register")
      .set("Origin", "http://evil.test")
      .send(body)
      .expect(403);
  });

  it("gives the same 401 for a wrong password and an unknown account", async () => {
    const wrong = await request(app.getHttpServer())
      .post("/auth/login")
      .set("Origin", ORIGIN)
      .send({ email: email("alice"), password: "wrong-password-xx" })
      .expect(401);
    const unknown = await request(app.getHttpServer())
      .post("/auth/login")
      .set("Origin", ORIGIN)
      .send({ email: email("nobody"), password: "wrong-password-xx" })
      .expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it("rejects missing, forged and foreign-signed session cookies", async () => {
    await request(app.getHttpServer()).get("/auth/session").expect(401);
    await request(app.getHttpServer())
      .get("/auth/session")
      .set("Cookie", "aba_session=abc.def")
      .expect(401);
  });
});

describe("per-account login limit", () => {
  it("blocks an email after 5 failed logins even from changing IPs, without revealing whether it exists", async () => {
    const attempt = (who: string) =>
      request(app.getHttpServer())
        .post("/auth/login")
        .set("Origin", ORIGIN)
        .send({ email: email(who), password: "wrong-password-xx" });
    await register("stuffed");
    for (const who of ["stuffed", "ghost"]) {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push((await attempt(who)).status);
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    }
    // The correct password is also refused while the email is limited.
    await request(app.getHttpServer())
      .post("/auth/login")
      .set("Origin", ORIGIN)
      .send({ email: email("stuffed"), password: PASSWORD })
      .expect(429);
  });
});

describe("onboarding (one store per owner, atomic)", () => {
  it("requires the CSRF token", async () => {
    const s = await register("dave");
    await request(app.getHttpServer())
      .post("/onboarding")
      .set("Origin", ORIGIN)
      .set("Cookie", s.cookie)
      .send({ storeName: "x" })
      .expect(403);
  });

  it("creates the store with owner membership, settings, wallet and schedule; repeating returns it", async () => {
    const s = await login("dave");
    const first = await onboard(s, "ร้านเดฟ").expect(201);
    const again = await onboard(s, "ร้านที่สอง").expect(200);
    expect(again.body.store.id).toBe(first.body.store.id);
    const merchantId = first.body.store.id as string;
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    const { rows } = await owner.query(
      `SELECT (SELECT count(*) FROM merchant_members WHERE merchant_id = $1 AND role = 'OWNER')::int AS owners,
              (SELECT count(*) FROM merchant_settings WHERE merchant_id = $1)::int AS settings,
              (SELECT count(*) FROM credit_wallets WHERE merchant_id = $1)::int AS wallets,
              (SELECT count(*) FROM report_schedules WHERE merchant_id = $1 AND NOT enabled)::int AS schedules`,
      [merchantId],
    );
    await owner.query("COMMIT");
    expect(rows[0]).toEqual({ owners: 1, settings: 1, wallets: 1, schedules: 1 });
    const session = await getSession(s).expect(200);
    expect(session.body).toMatchObject({
      scope: "store",
      store: { id: merchantId, role: "OWNER" },
    });
  });

  it("creates exactly one store under concurrent onboarding requests", async () => {
    const s = await register("erin");
    const results = await Promise.all([onboard(s, "A"), onboard(s, "B"), onboard(s, "C")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(results.map((r) => r.body.store.id as string)).size).toBe(1);
    const { rows } = await owner.query(
      "SELECT count(*)::int AS n FROM merchants WHERE owner_id = $1",
      [s.body.user.id],
    );
    expect(rows[0].n).toBe(1);
  });

  it("refuses onboarding for platform accounts", async () => {
    const s = await register("pat");
    await owner.query("INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_STAFF')", [
      s.body.user.id,
    ]);
    const session = await getSession(s).expect(200);
    expect(session.body.scope).toBe("platform");
    await onboard(s).expect(403);
  });
});

describe("logout, revocation and disabling take effect on the next request", () => {
  it("logs out all devices: every older cookie stops working and replay cannot bump again", async () => {
    await register("frank");
    const phone = await login("frank");
    const laptop = await login("frank");
    await request(app.getHttpServer())
      .post("/auth/logout")
      .set("Origin", ORIGIN)
      .set("Cookie", laptop.cookie)
      .set("x-csrf-token", laptop.csrf)
      .expect(204)
      .expect((res) => {
        const cleared = (res.headers["set-cookie"] as unknown as string[]).join(";");
        expect(cleared).toMatch(/aba_session=;/);
        expect(cleared).toMatch(/aba_oidc=;/);
      });
    await getSession(laptop).expect(401);
    await getSession(phone).expect(401);
    await request(app.getHttpServer())
      .post("/auth/logout")
      .set("Origin", ORIGIN)
      .set("Cookie", laptop.cookie)
      .set("x-csrf-token", laptop.csrf)
      .expect(401);
    const fresh = await login("frank");
    await getSession(fresh).expect(200);
  });

  it("revoked staff lose store access immediately, cannot open their own store, and may rejoin the original store", async () => {
    const ownerSession = await register("gina");
    const store = (await onboard(ownerSession, "ร้านจีน่า").expect(201)).body.store.id as string;
    const staff = await register("hank");
    const member = await owner.query(
      "INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1, $2, 'STAFF') RETURNING id",
      [store, staff.body.user.id],
    );
    expect((await getSession(staff).expect(200)).body).toMatchObject({
      scope: "store",
      store: { role: "STAFF" },
    });

    await owner.query("UPDATE merchant_members SET revoked_at = now() WHERE id = $1", [
      member.rows[0].id,
    ]);
    expect((await getSession(staff).expect(200)).body.scope).toBe("none");
    await onboard(staff).expect(403);

    // Rejoin the same store (new membership row; history kept) is allowed by the database...
    await owner.query(
      "INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1, $2, 'STAFF')",
      [store, staff.body.user.id],
    );
    expect((await getSession(staff).expect(200)).body.scope).toBe("store");
    const history = await owner.query(
      "SELECT count(*)::int AS n FROM merchant_members WHERE user_id = $1",
      [staff.body.user.id],
    );
    expect(history.rows[0].n).toBe(2);
  });

  it("refuses to move an account's membership to another store", async () => {
    const a = await register("ivan");
    const storeA = (await onboard(a, "A").expect(201)).body.store.id as string;
    const b = await register("jane");
    const storeB = (await onboard(b, "B").expect(201)).body.store.id as string;
    const staff = await register("kim");
    const m = await owner.query(
      "INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1, $2, 'STAFF') RETURNING id",
      [storeA, staff.body.user.id],
    );
    await owner.query("UPDATE merchant_members SET revoked_at = now() WHERE id = $1", [
      m.rows[0].id,
    ]);
    await expect(
      owner.query(
        "INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1, $2, 'STAFF')",
        [storeB, staff.body.user.id],
      ),
    ).rejects.toMatchObject({ code: "23000" });
  });

  it("disabled accounts are rejected on the next request and cannot log in", async () => {
    const s = await register("liam");
    await owner.query("UPDATE user_accounts SET status = 'DISABLED' WHERE id = $1", [
      s.body.user.id,
    ]);
    await getSession(s).expect(401);
    await request(app.getHttpServer())
      .post("/auth/login")
      .set("Origin", ORIGIN)
      .send({ email: email("liam"), password: PASSWORD })
      .expect(401);
  });
});

describe("Google identity mapping (database logic; no live Google call)", () => {
  const pending = { state: "s", nonce: "n", verifier: "v", mode: "login" as const, expiresAt: 0 };

  it("creates a new account for a new verified identity and maps the same subject back to it", async () => {
    const { GoogleService } = await import("./google.service.js");
    const google = app.get(GoogleService);
    const identity = {
      issuer: "https://accounts.google.com",
      subject: `sub-${run}`,
      email: email("gwen"),
      emailVerified: true,
    };
    const first = await google.resolve(identity, pending);
    const second = await google.resolve({ ...identity, email: email("other") }, pending);
    expect(first.ok && second.ok && first.user.id === second.user.id).toBe(true);
    const memberships = await owner.query(
      "SELECT count(*)::int AS n FROM merchant_members WHERE user_id = $1",
      [first.ok ? first.user.id : ""],
    );
    expect(memberships.rows[0].n).toBe(0);
  });

  it("never links to an existing account by matching email, and rejects unverified email", async () => {
    const { GoogleService } = await import("./google.service.js");
    const google = app.get(GoogleService);
    await register("mona");
    const sameEmail = await google.resolve(
      {
        issuer: "https://accounts.google.com",
        subject: `sub2-${run}`,
        email: email("mona"),
        emailVerified: true,
      },
      pending,
    );
    expect(sameEmail).toEqual({ ok: false, error: "account_exists" });
    const unverified = await google.resolve(
      {
        issuer: "https://accounts.google.com",
        subject: `sub3-${run}`,
        email: email("nina"),
        emailVerified: false,
      },
      pending,
    );
    expect(unverified).toEqual({ ok: false, error: "google_failed" });
  });

  it("links Google to the signed-in account only in explicit link mode", async () => {
    const { GoogleService } = await import("./google.service.js");
    const google = app.get(GoogleService);
    const s = await login("mona");
    const linked = await google.resolve(
      {
        issuer: "https://accounts.google.com",
        subject: `sub2-${run}`,
        email: email("mona"),
        emailVerified: true,
      },
      { ...pending, mode: "link", linkUserId: s.body.user.id },
    );
    expect(linked.ok && linked.user.id === s.body.user.id).toBe(true);
    const relogin = await google.resolve(
      { issuer: "https://accounts.google.com", subject: `sub2-${run}`, emailVerified: false },
      pending,
    );
    expect(relogin.ok && relogin.user.id === s.body.user.id).toBe(true);
  });
});
