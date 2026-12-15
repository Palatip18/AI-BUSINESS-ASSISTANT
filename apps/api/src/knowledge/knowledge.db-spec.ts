/**
 * TASK 010 integration tests — knowledge lifecycle, indexing and store-scoped retrieval against PostgreSQL +
 * pgvector, using the MOCK embedding provider (deterministic, no network). These are NOT live OpenAI tests.
 */
import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { EMBEDDING_PROVIDER, type MockEmbeddingProvider } from "../ai/embedding.js";
import { KnowledgeService } from "./knowledge.service.js";
import {
  ORIGIN,
  as,
  ownerWithStore,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let owner: Session;
let storeA: string;
let staff: Session;
let ownerB: Session;
let poorOwner: Session;
let mock: MockEmbeddingProvider;

const SHIPPING = {
  kind: "SHIPPING",
  title: "นโยบายการจัดส่ง",
  body: "ร้านจัดส่งสินค้าทุกวันจันทร์ถึงศุกร์ ส่งฟรีเมื่อซื้อครบ 500 บาท ค่าส่งปกติ 50 บาท ใช้เวลา 2-3 วันทำการ",
};
const RETURNS = {
  kind: "POLICY",
  title: "นโยบายคืนสินค้า",
  body: "ลูกค้าเปลี่ยนหรือคืนสินค้าได้ภายใน 7 วันหลังได้รับของ สินค้าต้องอยู่ในสภาพเดิมพร้อมใบเสร็จ",
};

async function fund(s: Session, amountMinor: number) {
  const t = await as(ctx, s)
    .post("/wallet/topups", { mode: "SIMULATED_QR", amountMinor, idempotencyKey: randomUUID() })
    .expect(201);
  await as(ctx, s).post(`/wallet/topups/${t.body.id}/simulate-qr-payment`).expect(200);
}
const balance = async (s: Session) =>
  (await as(ctx, s).get("/wallet").expect(200)).body as { balanceMinor: number; heldMinor: number };
const upload = (s: Session, bytes: Buffer, filename: string, contentType: string) =>
  ctx
    .http()
    .post("/store/knowledge/documents")
    .set("Cookie", s.cookie)
    .set("Origin", ORIGIN)
    .set("x-csrf-token", s.csrf)
    .attach("file", bytes, { filename, contentType });
async function tenantQuery(merchantId: string, sql: string, params: unknown[]) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    return await ctx.owner.query(sql, params);
  } finally {
    await ctx.owner.query("COMMIT");
  }
}
const search = async (s: Session, query: string) => {
  const r = await as(ctx, s).post("/store/knowledge/search", { query });
  if (r.status !== 200) throw new Error(`search ${r.status}: ${JSON.stringify(r.body)}`);
  return r;
};

beforeAll(async () => {
  ctx = await startApp();
  mock = ctx.app.get(EMBEDDING_PROVIDER);
  ({ session: owner, storeId: storeA } = await ownerWithStore(
    ctx,
    uniqueEmail("kb-a"),
    "ร้านความรู้ A",
  ));
  ownerB = (await ownerWithStore(ctx, uniqueEmail("kb-b"), "ร้านความรู้ B")).session;
  poorOwner = (await ownerWithStore(ctx, uniqueEmail("kb-poor"), "ร้านไม่มีเครดิต")).session;
  const staffEmail = uniqueEmail("kb-staff");
  const invite = await as(ctx, owner).post("/store/invitations", { email: staffEmail }).expect(201);
  staff = await register(ctx, staffEmail);
  await as(ctx, staff).post("/invitations/accept", { token: invite.body.token }).expect(201);
  // Demonstration rate for the MOCK embedding model: 1 satang per 1,000 units.
  const po = await register(ctx, uniqueEmail("kb-po"));
  await ctx.owner.query(
    "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
  );
  await ctx.owner.query(
    "INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')",
    [po.userId],
  );
  await as(ctx, po)
    .post("/platform/billing/rates", {
      provider: mock.provider,
      model: mock.model,
      category: "EMBEDDING_TOKENS",
      unit: "token",
      unitsPerPrice: 1000,
      priceMinor: 1,
      effectiveFrom: new Date(Date.now() - 1000).toISOString(),
    })
    .expect((r) => expect([201, 409]).toContain(r.status)); // shared demo rate may already be in force
  await fund(owner, 10_000);
  await fund(ownerB, 10_000);
});
afterAll(async () => {
  await ctx.close();
});

describe("knowledge lifecycle and retrieval (FR-04.08–11, MOCK embeddings)", () => {
  let shippingId: string;

  it("concurrent retrievals sharing a call key invoke the provider and charge only once", async () => {
    const service = ctx.app.get(KnowledgeService);
    const before = await balance(owner);
    const callKey = `concurrent-query:${randomUUID()}`;
    const original = mock.embed.bind(mock);
    let unblock!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const providerEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const spy = jest.spyOn(mock, "embed").mockImplementation(async (texts) => {
      entered();
      await gate;
      return original(texts);
    });
    const first = service.retrieve(storeA, "จัดส่งวันไหน", { callKey });
    let second: ReturnType<KnowledgeService["retrieve"]> | undefined;
    try {
      await providerEntered;
      second = service.retrieve(storeA, "จัดส่งวันไหน", { callKey });
      // Bound only the wait for an incorrectly duplicated provider call; always unblock in finally.
      const outcome = await Promise.race([
        second.then(
          () => "success",
          (e: unknown) => e,
        ),
        new Promise((resolve) =>
          setTimeout(() => resolve("duplicate provider call blocked at test gate"), 500),
        ),
      ]);
      expect(outcome).toMatchObject({ status: 409 });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      unblock();
      await Promise.allSettled([first, ...(second ? [second] : [])]);
      spy.mockRestore();
    }
    expect((await first).outcome).toBe("NO_MATCH");
    const after = await balance(owner);
    expect(before.balanceMinor - after.balanceMinor).toBe(1);
    expect(after.heldMinor).toBe(before.heldMinor);
    const records = await tenantQuery(
      storeA,
      "SELECT u.status, u.charge_minor::text FROM usage_records u JOIN credit_holds h ON h.id = u.hold_id WHERE h.call_key = $1",
      [callKey],
    );
    expect(records.rows).toEqual([{ status: "SETTLED", charge_minor: "1" }]);
  });

  it("only the Owner manages knowledge; drafts are not retrievable", async () => {
    await as(ctx, staff).post("/store/knowledge", SHIPPING).expect(403);
    const created = await as(ctx, owner).post("/store/knowledge", SHIPPING).expect(201);
    shippingId = created.body.id;
    expect(created.body).toMatchObject({ status: "DRAFT", version: 1, indexStatus: "PENDING" });
    expect((await search(owner, "ส่งฟรีเมื่อซื้อครบกี่บาท")).body.outcome).toBe("NO_MATCH");
    await as(ctx, staff).post(`/store/knowledge/${shippingId}/approve`).expect(403);
  });

  it("approval indexes with a credit hold settled from reported usage; staff can test search", async () => {
    const before = await balance(owner);
    const r = await as(ctx, owner).post(`/store/knowledge/${shippingId}/approve`).expect(200);
    expect(r.body.index).toMatchObject({ indexStatus: "INDEXED", generation: 1, mode: "MOCK" });
    const after = await balance(owner);
    expect(after.balanceMinor).toBeLessThan(before.balanceMinor);
    expect(after.heldMinor).toBe(0);

    const found = await search(staff, "ส่งฟรีเมื่อซื้อครบกี่บาท");
    expect(found.body).toMatchObject({ outcome: "FOUND", mode: "MOCK" });
    expect(found.body.chunks[0]).toMatchObject({ itemId: shippingId, version: 1 });
    // Unrelated question falls below the relevance floor: no invented answer.
    expect(
      (await search(staff, "Do you sell motorcycle engine parts wholesale?")).body.outcome,
    ).toBe("NO_MATCH");
  });

  it("another store can neither read nor retrieve this store's knowledge", async () => {
    await as(ctx, ownerB).get(`/store/knowledge/${shippingId}`).expect(404);
    await as(ctx, ownerB).post(`/store/knowledge/${shippingId}/edit`, SHIPPING).expect(404);
    expect((await search(ownerB, "ส่งฟรีเมื่อซื้อครบกี่บาท")).body.outcome).toBe("NO_MATCH");
  });

  it("editing creates a new draft; the old version serves until the new one is approved, then never again", async () => {
    const v2 = await as(ctx, owner)
      .post(`/store/knowledge/${shippingId}/edit`, {
        ...SHIPPING,
        body: SHIPPING.body.replace("500", "800"),
      })
      .expect(200);
    expect(v2.body).toMatchObject({ version: 2, status: "DRAFT" });
    let hit = (await search(owner, "ส่งฟรีเมื่อซื้อครบกี่บาท")).body.chunks[0];
    expect(hit).toMatchObject({ itemId: shippingId, version: 1 });
    await as(ctx, owner).post(`/store/knowledge/${v2.body.id}/approve`).expect(200);
    const all = (await search(owner, "ส่งฟรีเมื่อซื้อครบกี่บาท")).body.chunks as {
      itemId: string;
      content: string;
    }[];
    hit = all[0];
    expect(hit).toMatchObject({ itemId: v2.body.id, version: 2 });
    expect(all.some((c) => c.itemId === shippingId)).toBe(false);
    expect(all.some((c) => c.content.includes("500 บาท"))).toBe(false);
    const detail = await as(ctx, staff).get(`/store/knowledge/${v2.body.id}`).expect(200);
    expect(detail.body.versions.map((v: { status: string }) => v.status)).toEqual([
      "APPROVED",
      "SUPERSEDED",
    ]);
    shippingId = v2.body.id;
  });

  it("knowledge not yet effective is not retrieved; archiving removes it from retrieval", async () => {
    const future = await as(ctx, owner)
      .post("/store/knowledge", {
        ...RETURNS,
        effectiveFrom: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .expect(201);
    await as(ctx, owner).post(`/store/knowledge/${future.body.id}/approve`).expect(200);
    expect((await search(owner, "คืนสินค้าได้ภายในกี่วัน")).body.outcome).toBe("NO_MATCH");

    await as(ctx, owner).post(`/store/knowledge/${shippingId}/archive`).expect(200);
    expect((await search(owner, "ส่งฟรีเมื่อซื้อครบกี่บาท")).body.outcome).toBe("NO_MATCH");
    await as(ctx, owner).post(`/store/knowledge/${shippingId}/edit`, SHIPPING).expect(409);
  });

  it("failed indexing is visible and retryable; a rejected provider call releases the hold", async () => {
    const item = await as(ctx, owner).post("/store/knowledge", RETURNS).expect(201);
    mock.failNext = "REJECTED";
    const r = await as(ctx, owner).post(`/store/knowledge/${item.body.id}/approve`).expect(200);
    expect(r.body.index).toMatchObject({ indexStatus: "FAILED", reason: "PROVIDER_REJECTED" });
    expect((await balance(owner)).heldMinor).toBe(0);
    expect(
      (await as(ctx, owner).get(`/store/knowledge/${item.body.id}`).expect(200)).body.item
        .indexStatus,
    ).toBe("FAILED");
    expect((await search(owner, "คืนสินค้าได้ภายในกี่วัน")).body.outcome).toBe("NO_MATCH");
    const retry = await as(ctx, owner).post(`/store/knowledge/${item.body.id}/reindex`).expect(200);
    expect(retry.body).toMatchObject({ indexStatus: "INDEXED", generation: 2 });
    expect((await search(owner, "คืนสินค้าได้ภายในกี่วัน")).body.chunks[0].itemId).toBe(item.body.id);
  });

  it("a newer version that fails to index never takes the old version out of retrieval", async () => {
    const v1 = await as(ctx, owner)
      .post("/store/knowledge", {
        kind: "FAQ",
        title: "ช่องทางชำระเงิน",
        body: "ร้านรับชำระเงินผ่านการโอนธนาคารและพร้อมเพย์เท่านั้น",
      })
      .expect(201);
    await as(ctx, owner).post(`/store/knowledge/${v1.body.id}/approve`).expect(200);
    const v2 = await as(ctx, owner)
      .post(`/store/knowledge/${v1.body.id}/edit`, {
        kind: "FAQ",
        title: "ช่องทางชำระเงิน",
        body: "ร้านรับชำระเงินผ่านการโอนธนาคาร พร้อมเพย์ และบัตรเครดิต",
      })
      .expect(200);
    mock.failNext = "REJECTED";
    const r = await as(ctx, owner).post(`/store/knowledge/${v2.body.id}/approve`).expect(200);
    expect(r.body.index.indexStatus).toBe("FAILED");
    const hit = (await search(owner, "ร้านรับชำระเงินช่องทางไหนบ้าง")).body.chunks[0];
    expect(hit).toMatchObject({ itemId: v1.body.id, version: 1 });
    await as(ctx, owner).post(`/store/knowledge/${v2.body.id}/reindex`).expect(200);
    expect((await search(owner, "ร้านรับชำระเงินช่องทางไหนบ้าง")).body.chunks[0]).toMatchObject({
      itemId: v2.body.id,
      version: 2,
    });
  });

  it("an indeterminate provider result keeps the hold for reconciliation and does not publish", async () => {
    const item = await as(ctx, owner)
      .post("/store/knowledge", {
        kind: "FAQ",
        title: "เวลาเปิดร้าน",
        body: "ร้านเปิดทุกวัน 09:00 ถึง 20:00 น. ยกเว้นวันหยุดนักขัตฤกษ์",
      })
      .expect(201);
    mock.failNext = "INDETERMINATE";
    const r = await as(ctx, owner).post(`/store/knowledge/${item.body.id}/approve`).expect(200);
    expect(r.body.index).toMatchObject({ indexStatus: "FAILED", reason: "PROVIDER_INDETERMINATE" });
    const held = await tenantQuery(
      storeA,
      "SELECT h.state, u.status FROM credit_holds h JOIN usage_records u ON u.hold_id = h.id WHERE h.merchant_id = $1 AND h.call_key LIKE $2",
      [storeA, `embed:${item.body.id}:%`],
    );
    expect(held.rows).toEqual([{ state: "HELD", status: "PENDING_RECONCILIATION" }]);
    // The unknown call awaits reconciliation; a fresh attempt may still run.
    expect(
      (await as(ctx, owner).post(`/store/knowledge/${item.body.id}/reindex`).expect(200)).body
        .indexStatus,
    ).toBe("INDEXED");
  });

  it("without credits the item is approved but not indexed (no provider call)", async () => {
    const item = await as(ctx, poorOwner).post("/store/knowledge", SHIPPING).expect(201);
    const calls = mock.calls;
    const r = await as(ctx, poorOwner).post(`/store/knowledge/${item.body.id}/approve`).expect(200);
    expect(r.body).toMatchObject({ approved: true, index: { indexStatus: "FAILED" } });
    expect(mock.calls).toBe(calls);
    await as(ctx, poorOwner).post("/store/knowledge/search", { query: "ส่งฟรี" }).expect(402);
  });

  it("uploads TXT into a reviewable draft; unreadable files are rejected with a reason and not stored", async () => {
    const txt = Buffer.from(`${RETURNS.body}\n\nติดต่อร้านทาง LINE เพื่อขอเลขพัสดุ`, "utf8");
    const up = await upload(owner, txt, "นโยบาย.txt", "text/plain").expect(201);
    expect(up.body.item).toMatchObject({ kind: "DOCUMENT", status: "DRAFT", title: "นโยบาย.txt" });
    expect(up.body.item.body).toContain("7 วัน");
    const doc = await tenantQuery(
      storeA,
      "SELECT object_key, status FROM knowledge_documents WHERE id = $1",
      [up.body.item.documentId],
    );
    expect(doc.rows[0].object_key).toBe(`${storeA}/knowledge/${up.body.item.documentId}`);
    const bad = await upload(
      owner,
      Buffer.from("%PDF-1.7 not really"),
      "x.pdf",
      "application/pdf",
    ).expect(422);
    expect(bad.body.code).toBe("CORRUPT");
    await upload(staff, txt, "a.txt", "text/plain").expect(403);
  });
});
