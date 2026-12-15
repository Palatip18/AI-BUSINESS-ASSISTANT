/** Login rate limiting (in-memory, per client IP and route) against the real app and test database. */
import { afterAll, beforeAll, expect, it } from "@jest/globals";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import { config } from "dotenv";
import request from "supertest";
import type { App } from "supertest/types.js";

config({ path: "../../.env", quiet: true });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_RATE_LIMIT = "3";
process.env.WEB_ORIGIN = "http://web.test";
process.env.HEALTH_PROBE_SECONDS = "0";

let app: INestApplication<App>;

beforeAll(async () => {
  const { AppModule } = await import("../app.module.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  app.use(cookieParser());
  await app.init();
});

afterAll(async () => {
  await app.close();
});

it("returns 429 after the configured number of login attempts per minute", async () => {
  const attempt = () =>
    request(app.getHttpServer())
      .post("/auth/login")
      .set("Origin", "http://web.test")
      .send({ email: "limit@example.test", password: "wrong-password-xx" });
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await attempt()).status);
  expect(statuses).toEqual([401, 401, 401, 429, 429]);
});

it("never rate-limits session reads (every page load calls them)", async () => {
  const statuses = new Set<number>();
  for (let i = 0; i < 12; i++)
    statuses.add((await request(app.getHttpServer()).get("/auth/session")).status);
  expect([...statuses]).toEqual([401]);
});
