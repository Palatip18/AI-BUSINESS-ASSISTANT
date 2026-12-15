/**
 * FR-01.03 store settings integration test against the real API + PostgreSQL test DB:
 * every editable field round-trips through PUT /store/settings and GET /store/settings,
 * and invalid values are rejected without mutating the stored settings.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  as,
  ownerWithStore,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let owner: Session;

const settings = {
  storeName: "ร้านตั้งค่าครบทุกฟิลด์",
  holdMinutes: 45,
  salesPolicy: "เปลี่ยนสินค้าได้ภายใน 7 วัน",
  paymentPolicy: "ชำระเงินภายใน 45 นาทีหลังยืนยัน",
  shippingPolicy: "จัดส่งทุกวันจันทร์-ศุกร์",
  shippingFeeMinor: 4500,
  freeShippingMinSubtotalMinor: 120000,
  bankInstruction: "บัญชีจำลอง ธนาคารทดสอบ 000-0-00000-0",
};

beforeAll(async () => {
  ctx = await startApp();
  ({ session: owner } = await ownerWithStore(ctx, uniqueEmail("gap-settings"), "ร้านเริ่มต้น"));
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-01.03 store settings round-trip and validation", () => {
  it("saves every field and returns each field unchanged on PUT and GET", async () => {
    const saved = await as(ctx, owner).put("/store/settings", settings).expect(200);
    expect(saved.body).toEqual({ ...settings, aiEnabled: false });

    const fetched = await as(ctx, owner).get("/store/settings").expect(200);
    expect(fetched.body).toEqual({ ...settings, aiEnabled: false });
    expect(fetched.body).toMatchObject({
      storeName: settings.storeName,
      holdMinutes: settings.holdMinutes,
      salesPolicy: settings.salesPolicy,
      paymentPolicy: settings.paymentPolicy,
      shippingPolicy: settings.shippingPolicy,
      shippingFeeMinor: settings.shippingFeeMinor,
      freeShippingMinSubtotalMinor: settings.freeShippingMinSubtotalMinor,
      bankInstruction: settings.bankInstruction,
    });
  });

  it("rejects negative fee and other invalid values, keeping the saved settings intact", async () => {
    await as(ctx, owner)
      .put("/store/settings", { ...settings, shippingFeeMinor: -1 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, freeShippingMinSubtotalMinor: -100 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, shippingFeeMinor: 10.5 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, holdMinutes: 4 })
      .expect(400);
    await as(ctx, owner)
      .put("/store/settings", { ...settings, storeName: "" })
      .expect(400);

    const fetched = await as(ctx, owner).get("/store/settings").expect(200);
    expect(fetched.body).toEqual({ ...settings, aiEnabled: false });
  });
});
