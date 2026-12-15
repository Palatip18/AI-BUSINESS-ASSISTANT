/** Shared helpers for integration tests (excluded from the production build). */
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import { config } from "dotenv";
import pg from "pg";
import request from "supertest";
import type { App } from "supertest/types.js";

config({ path: "../../.env", quiet: true });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_RATE_LIMIT ??= "1000";
process.env.WEB_ORIGIN = "http://web.test";
process.env.HEALTH_PROBE_SECONDS = "0";
process.env.REPORT_SCHEDULER_SECONDS = "0";
process.env.LINE_PROVIDER = "mock";
process.env.AI_PROVIDER = "mock";
process.env.LINE_CREDENTIAL_KEYS ??= `t1:${Buffer.alloc(32, 7).toString("base64")}`;
process.env.LINE_CREDENTIAL_ACTIVE_KEY ??= "t1";

export const ORIGIN = "http://web.test";
export const PASSWORD = "synthetic-password-123";

export interface Session {
  cookie: string;
  csrf: string;
  userId: string;
  email: string;
}

export interface TestContext {
  app: INestApplication<App>;
  /** Schema-owner connection for arranging state the API does not expose. */
  owner: pg.Client;
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

export async function startApp(): Promise<TestContext> {
  const { AppModule } = await import("../app.module.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ rawBody: true });
  app.use(cookieParser());
  await app.init();
  const owner = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await owner.connect();
  return {
    app,
    owner,
    http: () => request(app.getHttpServer()),
    close: async () => {
      await owner.end();
      await app.close();
    },
  };
}

const sessionFrom = (res: request.Response, email: string): Session => {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  const cookie = raw?.find((c) => c.startsWith("aba_session="))?.split(";")[0];
  if (!cookie) throw new Error(`no session cookie (status ${res.status})`);
  const body = res.body as { csrfToken: string; user: { id: string } };
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
};

export async function register(ctx: TestContext, email: string): Promise<Session> {
  const res = await ctx
    .http()
    .post("/auth/register")
    .set("Origin", ORIGIN)
    .send({ email, password: PASSWORD });
  return sessionFrom(res, email);
}

export async function login(ctx: TestContext, email: string): Promise<Session> {
  const res = await ctx
    .http()
    .post("/auth/login")
    .set("Origin", ORIGIN)
    .send({ email, password: PASSWORD });
  return sessionFrom(res, email);
}

/** Authenticated request with cookie, origin and CSRF header. */
export function as(ctx: TestContext, s: Session) {
  const withAuth = (r: request.Test) =>
    r.set("Cookie", s.cookie).set("Origin", ORIGIN).set("x-csrf-token", s.csrf);
  return {
    get: (path: string) => ctx.http().get(path).set("Cookie", s.cookie),
    post: (path: string, body?: object) => withAuth(ctx.http().post(path)).send(body ?? {}),
    put: (path: string, body: object) => withAuth(ctx.http().put(path)).send(body),
    patch: (path: string, body: object) => withAuth(ctx.http().patch(path)).send(body),
    delete: (path: string) => withAuth(ctx.http().delete(path)),
  };
}

/** Registers an owner and onboards a store; returns the owner session (re-read after onboarding). */
export async function ownerWithStore(ctx: TestContext, email: string, storeName: string) {
  const s = await register(ctx, email);
  const res = await as(ctx, s).post("/onboarding", { storeName });
  return { session: s, storeId: (res.body as { store: { id: string } }).store.id };
}

export const uniqueEmail = (name: string) =>
  `${name}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`;
