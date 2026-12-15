/**
 * FR-08.08 integration test against the real API + PostgreSQL test DB: report recipients are linked to a
 * member's LINE identity only by a single-use code sent from the entered userId through the store's own
 * MOCK LINE OA. No live provider is called; webhooks are signed exactly like LINE.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { LINE_CLIENT, type MockLineClient } from "../line/line-client.js";
import { signLineBody } from "../line/line-signature.js";
import { ReportsService } from "../reports/reports.service.js";
import {
  as,
  ORIGIN,
  ownerWithStore,
  PASSWORD,
  register,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
let ownerA: Session;
let storeA: string;
let ownerB: Session;
let storeB: string;
let staffBound: Session;
let staffBoundMemberId: string;
let staffOther: Session;
let staffOtherMemberId: string;
let reports: ReportsService;
let lineMock: MockLineClient;
let pathA: string;
let pathB: string;
let botA: string;
let botB: string;
let secretA: string;
let secretB: string;

const newUserId = () => `U${randomBytes(16).toString("hex")}`;
const newSecret = () => randomBytes(16).toString("hex");

function webhookPath(url: string) {
  return new URL(url).pathname.replace(/^\/api/, "");
}

function postWebhook(path: string, body: object, channelSecret: string) {
  const raw = Buffer.from(JSON.stringify(body));
  return ctx
    .http()
    .post(path)
    .set("Content-Type", "application/json")
    .set("x-line-signature", signLineBody(raw, channelSecret))
    .send(raw.toString());
}

function textEvent(userId: string, text: string, eventId = randomUUID()) {
  return {
    type: "message",
    webhookEventId: eventId,
    timestamp: Date.now(),
    deliveryContext: { isRedelivery: false },
    source: { type: "user", userId },
    replyToken: "reply-token-synthetic",
    message: { id: `m-${eventId}`, type: "text", text },
  };
}

async function sendText(
  path: string,
  channelSecret: string,
  destination: string,
  userId: string,
  text: string,
) {
  await postWebhook(path, { destination, events: [textEvent(userId, text)] }, channelSecret).expect(
    200,
  );
}

async function q(merchantId: string, sql: string, params: unknown[] = []) {
  await ctx.owner.query("BEGIN");
  try {
    await ctx.owner.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    return (await ctx.owner.query(sql, params)).rows as Record<string, unknown>[];
  } finally {
    await ctx.owner.query("COMMIT");
  }
}

async function inviteAndJoin(owner: Session, merchantId: string, email: string) {
  const invite = await as(ctx, owner).post("/store/invitations", { email }).expect(201);
  const session = await register(ctx, email);
  await as(ctx, session).post("/invitations/accept", { token: invite.body.token }).expect(201);
  const rows = await q(
    merchantId,
    "SELECT id FROM merchant_members WHERE merchant_id = $1 AND user_id = $2",
    [merchantId, session.userId],
  );
  return { session, memberId: String(rows[0]!.id) };
}

async function connectOwner(owner: Session, bot: string, secret: string) {
  const connected = await as(ctx, owner)
    .post("/store/line/credentials", {
      channelSecret: secret,
      channelAccessToken: `mock-token:${bot}`,
      currentPassword: PASSWORD,
    })
    .expect(201);
  const path = webhookPath(connected.body.webhookUrl as string);
  await postWebhook(path, { destination: bot, events: [] }, secret).expect(200);
  return path;
}

async function eventCounts(merchantId: string) {
  const [row] = await q(
    merchantId,
    `SELECT (SELECT count(*) FROM customers)::int AS customers,
            (SELECT count(*) FROM customer_identities)::int AS identities,
            (SELECT count(*) FROM conversations)::int AS conversations,
            (SELECT count(*) FROM messages)::int AS messages`,
  );
  return row!;
}

async function recipient(id: string, merchantId = storeA) {
  const [row] = await q(merchantId, "SELECT * FROM report_recipients WHERE id = $1", [id]);
  return row!;
}

async function deliverNewReport(merchantId: string, businessDate: string) {
  const id = await reports.generate(
    merchantId,
    businessDate,
    "Asia/Bangkok",
    `TEST:${randomUUID()}`,
    new Date(),
    { deliver: false, narrative: false },
  );
  await reports.deliver(merchantId, id);
  return id;
}

beforeAll(async () => {
  ctx = await startApp();
  reports = ctx.app.get(ReportsService);
  lineMock = ctx.app.get(LINE_CLIENT);

  ({ session: ownerA, storeId: storeA } = await ownerWithStore(
    ctx,
    uniqueEmail("recipient-a"),
    "ร้านผู้รับรายงาน A",
  ));
  ({ session: ownerB, storeId: storeB } = await ownerWithStore(
    ctx,
    uniqueEmail("recipient-b"),
    "ร้านผู้รับรายงาน B",
  ));

  ({ session: staffBound, memberId: staffBoundMemberId } = await inviteAndJoin(
    ownerA,
    storeA,
    uniqueEmail("recipient-bound"),
  ));
  ({ session: staffOther, memberId: staffOtherMemberId } = await inviteAndJoin(
    ownerA,
    storeA,
    uniqueEmail("recipient-other"),
  ));

  await as(ctx, ownerA)
    .put("/store/reports/schedule", {
      enabled: true,
      deliveryEnabled: true,
      localTime: "00:00",
      timezone: "Asia/Bangkok",
      maxSendsPerRun: 20,
    })
    .expect(200);

  botA = newUserId();
  secretA = newSecret();
  pathA = await connectOwner(ownerA, botA, secretA);
  botB = newUserId();
  secretB = newSecret();
  pathB = await connectOwner(ownerB, botB, secretB);
});

afterAll(async () => {
  await ctx.close();
});

describe("FR-08.08 report recipient LINE linking", () => {
  const pendingUser = newUserId();
  let primaryId: string;
  let primaryCode: string;

  it("a new recipient is PENDING and is skipped by report delivery", async () => {
    const added = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: pendingUser,
        displayLabel: "ผู้จัดการ",
      })
      .expect(201);
    primaryId = added.body.id as string;
    expect(added.body.status).toBe("PENDING");

    await deliverNewReport(storeA, "2026-02-01");
    expect(lineMock.sent.some((s) => s.to === pendingUser)).toBe(false);
    const rows = await q(
      storeA,
      "SELECT count(*)::int AS n FROM report_deliveries WHERE recipient_id = $1",
      [primaryId],
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it("only the bound member can request a code; the code is shown once and stored only as a hash", async () => {
    const res = await as(ctx, staffBound)
      .post(`/store/reports/recipients/${primaryId}/link-code`)
      .expect(201);
    primaryCode = res.body.code as string;
    expect(primaryCode).toMatch(/^[A-Z0-9]{10}$/);
    expect(res.body.expiresAt).toBeDefined();

    await as(ctx, staffOther).post(`/store/reports/recipients/${primaryId}/link-code`).expect(404);
    await as(ctx, ownerA).post(`/store/reports/recipients/${primaryId}/link-code`).expect(404);
    await as(ctx, ownerB).post(`/store/reports/recipients/${primaryId}/link-code`).expect(404);
    await ctx
      .http()
      .post(`/store/reports/recipients/${primaryId}/link-code`)
      .set("Origin", ORIGIN)
      .send({})
      .expect((r) => expect([401, 403]).toContain(r.status));

    // The code is never returned by a later read route.
    const schedule = await as(ctx, ownerA).get("/store/reports/schedule").expect(200);
    expect(JSON.stringify(schedule.body)).not.toContain(primaryCode);

    const row = await recipient(primaryId);
    expect(row.status).toBe("PENDING");
    const stored = Buffer.from(row.link_nonce_hash as Buffer);
    expect(stored).toHaveLength(32);
    expect(stored.equals(createHash("sha256").update(primaryCode).digest())).toBe(true);
    expect(stored.toString("utf8")).not.toContain(primaryCode);
  });

  it("LINK from the entered userId verifies the recipient and creates no customer, conversation or message", async () => {
    const before = await eventCounts(storeA);
    await sendText(pathA, secretA, botA, pendingUser, `LINK ${primaryCode}`);
    const after = await eventCounts(storeA);

    expect(after).toEqual(before);
    const identities = await q(
      storeA,
      "SELECT count(*)::int AS n FROM customer_identities WHERE provider_user_id = $1",
      [pendingUser],
    );
    expect(Number(identities[0]!.n)).toBe(0);

    const [channel] = await q(
      storeA,
      "SELECT active_revision FROM sales_channels WHERE status = 'ACTIVE'",
    );
    const row = await recipient(primaryId);
    expect(row.status).toBe("VERIFIED");
    expect(row.verified_at).not.toBeNull();
    expect(row.consented_at).not.toBeNull();
    expect(row.verified_channel_revision).toBe(channel!.active_revision);
    expect(row.link_used_at).not.toBeNull();
    expect(row.link_nonce_hash).toBeNull();

    const event = await q(
      storeA,
      "SELECT status FROM webhook_events ORDER BY received_at DESC LIMIT 1",
    );
    expect(event[0]!.status).toBe("IGNORED");
  });

  it("a used code cannot be reused after unlink/re-add, and an expired code does not verify", async () => {
    await as(ctx, ownerA).delete(`/store/reports/recipients/${primaryId}`).expect(204);
    const readded = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: pendingUser,
        displayLabel: null,
      })
      .expect(201);
    const readdedId = readded.body.id as string;
    expect(readded.body.status).toBe("PENDING");

    await sendText(pathA, secretA, botA, pendingUser, `LINK ${primaryCode}`);
    let row = await recipient(readdedId);
    expect(row.status).toBe("PENDING");
    expect(row.verified_at).toBeNull();

    // A fresh code that expires before it is sent must not verify either.
    const fresh = await as(ctx, staffBound)
      .post(`/store/reports/recipients/${readdedId}/link-code`)
      .expect(201);
    await q(
      storeA,
      "UPDATE report_recipients SET link_expires_at = now() - interval '1 minute' WHERE id = $1",
      [readdedId],
    );
    await sendText(pathA, secretA, botA, pendingUser, `LINK ${fresh.body.code as string}`);
    row = await recipient(readdedId);
    expect(row.status).toBe("PENDING");
    expect(row.verified_at).toBeNull();
    expect(row.link_used_at).toBeNull();
  });

  it("LINK from a different userId does not verify and burns the code", async () => {
    const enteredUser = newUserId();
    const wrongUser = newUserId();
    const added = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: enteredUser,
        displayLabel: null,
      })
      .expect(201);
    const id = added.body.id as string;
    const code = (
      await as(ctx, staffBound).post(`/store/reports/recipients/${id}/link-code`).expect(201)
    ).body.code as string;

    await sendText(pathA, secretA, botA, wrongUser, `LINK ${code}`);
    let row = await recipient(id);
    expect(row.status).toBe("PENDING");
    expect(row.verified_at).toBeNull();
    expect(row.link_used_at).not.toBeNull();
    expect(row.link_nonce_hash).toBeNull();

    // The same code is now burned: the entered userId can no longer use it.
    await sendText(pathA, secretA, botA, enteredUser, `LINK ${code}`);
    row = await recipient(id);
    expect(row.status).toBe("PENDING");
    expect(row.verified_at).toBeNull();
  });

  it("a code issued in store A sent to store B's webhook never verifies", async () => {
    const user = newUserId();
    const added = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: user,
        displayLabel: null,
      })
      .expect(201);
    const id = added.body.id as string;
    const code = (
      await as(ctx, staffBound).post(`/store/reports/recipients/${id}/link-code`).expect(201)
    ).body.code as string;

    await sendText(pathB, secretB, botB, user, `LINK ${code}`);
    const row = await recipient(id);
    expect(row.status).toBe("PENDING");
    expect(row.verified_at).toBeNull();
    expect(row.link_used_at).toBeNull();
    expect(row.link_nonce_hash).not.toBeNull();
    expect(storeB).not.toBe(storeA);
  });

  it("STOP from the verified userId disables the recipient and later delivery skips it", async () => {
    const user = newUserId();
    const added = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: user,
        displayLabel: "หยุดรับ",
      })
      .expect(201);
    const id = added.body.id as string;
    const code = (
      await as(ctx, staffBound).post(`/store/reports/recipients/${id}/link-code`).expect(201)
    ).body.code as string;
    await sendText(pathA, secretA, botA, user, `LINK ${code}`);
    expect((await recipient(id)).status).toBe("VERIFIED");

    await sendText(pathA, secretA, botA, user, "STOP");
    const stopped = await recipient(id);
    expect(stopped.status).toBe("DISABLED");
    expect(stopped.disabled_at).not.toBeNull();

    await deliverNewReport(storeA, "2026-02-02");
    expect(lineMock.sent.some((s) => s.to === user)).toBe(false);
    const rows = await q(
      storeA,
      "SELECT count(*)::int AS n FROM report_deliveries WHERE recipient_id = $1",
      [id],
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it("rejects a duplicate active userId in the same channel", async () => {
    const user = newUserId();
    await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: user,
        displayLabel: null,
      })
      .expect(201);
    await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: user,
        displayLabel: "ซ้ำ",
      })
      .expect(409);
    const rows = await q(
      storeA,
      "SELECT count(*)::int AS n FROM report_recipients WHERE line_user_id = $1 AND disabled_at IS NULL",
      [user],
    );
    expect(Number(rows[0]!.n)).toBe(1);
  });

  it("a verified recipient whose member is revoked is not sent to", async () => {
    const user = newUserId();
    const added = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffOtherMemberId,
        lineUserId: user,
        displayLabel: "ถูกถอน",
      })
      .expect(201);
    const id = added.body.id as string;
    const code = (
      await as(ctx, staffOther).post(`/store/reports/recipients/${id}/link-code`).expect(201)
    ).body.code as string;
    await sendText(pathA, secretA, botA, user, `LINK ${code}`);
    expect((await recipient(id)).status).toBe("VERIFIED");

    await as(ctx, ownerA).post(`/store/members/${staffOtherMemberId}/revoke`).expect(204);
    await deliverNewReport(storeA, "2026-02-03");
    expect(lineMock.sent.some((s) => s.to === user)).toBe(false);
    const rows = await q(
      storeA,
      "SELECT count(*)::int AS n FROM report_deliveries WHERE recipient_id = $1",
      [id],
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it("a verified recipient whose channel revision changed is not sent to", async () => {
    const user = newUserId();
    const added = await as(ctx, ownerA)
      .post("/store/reports/recipients", {
        memberId: staffBoundMemberId,
        lineUserId: user,
        displayLabel: "ช่องทางเปลี่ยน",
      })
      .expect(201);
    const id = added.body.id as string;
    const code = (
      await as(ctx, staffBound).post(`/store/reports/recipients/${id}/link-code`).expect(201)
    ).body.code as string;
    await sendText(pathA, secretA, botA, user, `LINK ${code}`);
    const verified = await recipient(id);
    expect(verified.status).toBe("VERIFIED");

    // Replace the OA credentials with a new configuration revision and activate it with a signed webhook.
    const connected = await as(ctx, ownerA)
      .post("/store/line/credentials", {
        channelSecret: secretA,
        channelAccessToken: `mock-token:${botA}`,
        currentPassword: PASSWORD,
      })
      .expect(201);
    expect(connected.body.status).toBe("PENDING_VERIFICATION");
    await postWebhook(pathA, { destination: botA, events: [] }, secretA).expect(200);

    const [channel] = await q(
      storeA,
      "SELECT active_revision FROM sales_channels WHERE status = 'ACTIVE'",
    );
    expect(Number(channel!.active_revision)).toBeGreaterThan(
      Number(verified.verified_channel_revision),
    );
    const stillVerified = await recipient(id);
    expect(stillVerified.status).toBe("VERIFIED");
    expect(stillVerified.verified_channel_revision).not.toBe(channel!.active_revision);

    await deliverNewReport(storeA, "2026-02-04");
    expect(lineMock.sent.some((s) => s.to === user)).toBe(false);
    const rows = await q(
      storeA,
      "SELECT count(*)::int AS n FROM report_deliveries WHERE recipient_id = $1",
      [id],
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });
});
