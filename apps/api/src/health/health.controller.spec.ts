import { jest } from "@jest/globals";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import type { App } from "supertest/types.js";
import { PrismaService } from "../database/prisma.service.js";
import { HealthController } from "./health.controller.js";

describe("HealthController", () => {
  let app: INestApplication<App>;
  const prisma = { $queryRaw: jest.fn<() => Promise<unknown>>() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: prisma }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /health returns ok", async () => {
    await request(app.getHttpServer()).get("/health").expect(200, { status: "ok" });
  });

  it("GET /health/ready returns ok when the database answers", async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ "?column?": 1 }]);
    await request(app.getHttpServer()).get("/health/ready").expect(200, { status: "ok" });
  });

  it("GET /health/ready returns 503 when the database fails", async () => {
    prisma.$queryRaw.mockRejectedValueOnce(new Error("connection refused"));
    await request(app.getHttpServer()).get("/health/ready").expect(503);
  });
});
