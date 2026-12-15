/**
 * FR-06.05 integration test (real API + PostgreSQL test DB): payment-evidence retrieval fails because the
 * object-storage provider throws. Uses Nest's DI overrideProvider(OBJECT_STORAGE) to inject a failing provider.
 * Asserts a safe controlled HTTP error (no stack/secret leak) and that the order/payment state is unchanged.
 *
 * NOTE: OrdersService.evidence() does not map storage failures to a dedicated application error code; Nest's
 * default exception filter returns a generic 500 { statusCode, message }. This test asserts what the current
 * API guarantees (safe generic 500, no leak, unchanged state) and the missing domain error code is reported
 * as a gap.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import pg from "pg";
import request from "supertest";
import type { App } from "supertest/types.js";
import {
  as,
  ORIGIN,
  ownerWithStore,
  type Session,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";
import { LocalObjectStorage, OBJECT_STORAGE, type ObjectStorage } from "../storage/object-storage.js";

let ctx: TestContext;
let owner: Session;

let failGet: Error | null = null;
const realStorage = new LocalObjectStorage(process.env.STORAGE_DIR ?? ".storage");
const failingStorage: ObjectStorage = {
  kind: "LOCAL",
  put: (key, bytes) => realStorage.put(key, bytes),
  get: async (key) => {
    if (failGet) throw failGet;
    return realStorage.get(key);
  },
  delete: (key) => realStorage.delete(key),
};

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
]);

function uploadEvidence(orderId: string) {
  return ctx
    .http()
    .post(`/orders/${orderId}/evidence`)
    .set("Cookie", owner.cookie)
    .set("Origin", ORIGIN)
    .set("x-csrf-token", owner.csrf)
    .attach("file", PNG, { filename: "slip.png", contentType: "image/png" });
}

beforeAll(async () => {
  const { AppModule } = await import("../app.module.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OBJECT_STORAGE)
    .useValue(failingStorage)
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ rawBody: true });
  app.use(cookieParser());
  await app.init();
  const ownerClient = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await ownerClient.connect();
  ctx = {
    app,
    owner: ownerClient,
    http: () => request(app.getHttpServer()),
    close: async () => {
      await ownerClient.end();
      await app.close();
    },
  };

  ({ session: owner } = await ownerWithStore(
    ctx,
    uniqueEmail("evidence-fail"),
    "ร้านหลักฐานล้มเหลว",
  ));
  await as(ctx, owner)
    .put("/store/settings", {
      storeName: "ร้านหลักฐานล้มเหลว",
      holdMinutes: 30,
      salesPolicy: null,
      paymentPolicy: null,
      shippingPolicy: null,
      shippingFeeMinor: 5000,
      freeShippingMinSubtotalMinor: null,
      bankInstruction: "บัญชีจำลอง",
    })
    .expect(200);
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-06.05 evidence retrieval storage failure", () => {
  it("returns a safe 500 without stack/secret leak and leaves order/payment state unchanged", async () => {
    const sku = `EVID-${randomUUID().slice(0, 8).toUpperCase()}`;
    const created = await as(ctx, owner)
      .post("/catalog/products", {
        name: "สินค้าหลักฐาน",
        category: "ทดสอบ",
        description: null,
        salesUnit: "ชิ้น",
        variants: [{ sku, label: "มาตรฐาน", priceMinor: 10000, initialStock: 5 }],
      })
      .expect(201);
    const variantId = created.body.variants[0].id as string;
    const customerId = (
      await as(ctx, owner)
        .post("/customers", { displayName: "ลูกค้าหลักฐาน" })
        .expect(201)
    ).body.id as string;
    const draft = (
      await as(ctx, owner)
        .post("/orders", { customerId, items: [{ variantId, qty: 1 }] })
        .expect(201)
    ).body;
    const confirmed = await as(ctx, owner)
      .post(`/orders/${draft.id}/confirm`, {
        version: draft.version,
        summaryHash: draft.quote.summaryHash,
        idempotencyKey: randomUUID(),
      })
      .expect(200);
    expect(confirmed.body.state).toBe("RESERVED_WAITING_PAYMENT");

    const uploaded = await uploadEvidence(draft.id).expect(201);
    const evidenceId = uploaded.body.evidenceId as string;
    const paymentId = uploaded.body.paymentId as string;

    const orderBefore = await as(ctx, owner).get(`/orders/${draft.id}`).expect(200);
    expect(orderBefore.body).toMatchObject({
      state: "RESERVED_WAITING_PAYMENT",
      payments: [{ id: paymentId, status: "PENDING_VERIFICATION", evidenceId }],
    });

    const secret = `SECRET-EVIDENCE-${randomUUID()}`;
    failGet = Object.assign(
      new Error(`storage read failed for ${secret} at /srv/private/evidence/${evidenceId}`),
      { code: "EIO" },
    );

    const res = await as(ctx, owner).get(`/evidence/${evidenceId}`);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ statusCode: 500, message: "Internal server error" });
    const text = res.text || JSON.stringify(res.body);
    expect(text).not.toContain(secret);
    expect(text).not.toContain("EIO");
    expect(text).not.toContain("/srv/private");
    expect(text).not.toContain("Error:");
    expect(text.toLowerCase()).not.toContain("stack");
    expect(text).not.toMatch(/\bat\s+\S+:\d+:\d+/);

    const orderAfter = await as(ctx, owner).get(`/orders/${draft.id}`).expect(200);
    expect(orderAfter.body).toEqual(orderBefore.body);

    // The underlying object was not deleted by the failed read; access recovers once storage is healthy.
    failGet = null;
    const recovered = await as(ctx, owner).get(`/evidence/${evidenceId}`).expect(200);
    expect(recovered.headers["content-type"]).toContain("image/png");
    expect(recovered.headers["cache-control"]).toBe("private, no-store");
  });
});
