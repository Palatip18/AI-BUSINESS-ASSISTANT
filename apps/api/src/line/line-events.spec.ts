import { parseLineWebhook } from "./line-events.js";

function bodyWith(events: unknown[]) {
  return { destination: "U4af4980629", events };
}

describe("parseLineWebhook", () => {
  it("normalizes a text message from a user", () => {
    const result = parseLineWebhook({
      destination: "U4af4980629",
      events: [
        {
          type: "message",
          mode: "active",
          timestamp: 1462629479859,
          webhookEventId: "01FZ74A0TDDPYRVKNK77XKC3ZR",
          deliveryContext: { isRedelivery: false },
          source: { type: "user", userId: "U4af4980629" },
          replyToken: "synthetic-reply-token",
          message: { id: "444573844", type: "text", text: "Hello, world" },
        },
      ],
    });

    expect(result.destination).toBe("U4af4980629");
    expect(result.events).toEqual([
      {
        webhookEventId: "01FZ74A0TDDPYRVKNK77XKC3ZR",
        type: "message",
        timestampMs: 1462629479859,
        isRedelivery: false,
        userId: "U4af4980629",
        replyToken: "synthetic-reply-token",
        message: { id: "444573844", kind: "text", text: "Hello, world" },
        postbackData: null,
      },
    ]);
  });

  it("normalizes an image message with no text", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "message",
          timestamp: 1610000000000,
          webhookEventId: "evt-image",
          source: { type: "user", userId: "U1" },
          replyToken: "reply-token",
          message: { id: "msg-image", type: "image", contentProvider: { type: "line" } },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-image",
        type: "message",
        timestampMs: 1610000000000,
        isRedelivery: false,
        userId: "U1",
        replyToken: "reply-token",
        message: { id: "msg-image", kind: "image", text: null },
        postbackData: null,
      },
    ]);
  });

  it("normalizes follow and unfollow events", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "follow",
          timestamp: 1610000000001,
          webhookEventId: "evt-follow",
          deliveryContext: { isRedelivery: false },
          source: { type: "user", userId: "U2" },
          replyToken: "follow-reply",
        },
        {
          type: "unfollow",
          timestamp: 1610000000002,
          webhookEventId: "evt-unfollow",
          deliveryContext: { isRedelivery: false },
          source: { type: "user", userId: "U2" },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-follow",
        type: "follow",
        timestampMs: 1610000000001,
        isRedelivery: false,
        userId: "U2",
        replyToken: "follow-reply",
        message: null,
        postbackData: null,
      },
      {
        webhookEventId: "evt-unfollow",
        type: "unfollow",
        timestampMs: 1610000000002,
        isRedelivery: false,
        userId: "U2",
        replyToken: null,
        message: null,
        postbackData: null,
      },
    ]);
  });

  it("normalizes postback events", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "postback",
          timestamp: 1610000000003,
          webhookEventId: "evt-postback",
          source: { type: "user", userId: "U3" },
          replyToken: "postback-reply",
          postback: { data: "action=buy&item=1", params: { date: "2021-01-01" } },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-postback",
        type: "postback",
        timestampMs: 1610000000003,
        isRedelivery: false,
        userId: "U3",
        replyToken: "postback-reply",
        message: null,
        postbackData: "action=buy&item=1",
      },
    ]);
  });

  it("truncates postback data to 300 characters", () => {
    const data = "x".repeat(400);
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "postback",
          timestamp: 1610000000004,
          webhookEventId: "evt-postback-long",
          source: { type: "user", userId: "U3" },
          postback: { data },
        },
      ]),
    );

    expect(events[0]!.postbackData).toBe("x".repeat(300));
  });

  it("gives userId null for group sources", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "message",
          timestamp: 1610000000005,
          webhookEventId: "evt-group",
          source: { type: "group", groupId: "C1234", userId: "U4" },
          replyToken: "group-reply",
          message: { id: "msg-group", type: "text", text: "hi group" },
        },
        {
          type: "message",
          timestamp: 1610000000006,
          webhookEventId: "evt-room",
          source: { type: "room", roomId: "R1234", userId: "U5" },
          message: { id: "msg-room", type: "text", text: "hi room" },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-group",
        type: "message",
        timestampMs: 1610000000005,
        isRedelivery: false,
        userId: null,
        replyToken: "group-reply",
        message: { id: "msg-group", kind: "text", text: "hi group" },
        postbackData: null,
      },
      {
        webhookEventId: "evt-room",
        type: "message",
        timestampMs: 1610000000006,
        isRedelivery: false,
        userId: null,
        replyToken: null,
        message: { id: "msg-room", kind: "text", text: "hi room" },
        postbackData: null,
      },
    ]);
  });

  it("reads the redelivery flag from deliveryContext", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "follow",
          timestamp: 1610000000007,
          webhookEventId: "evt-redelivered",
          deliveryContext: { isRedelivery: true },
          source: { type: "user", userId: "U6" },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-redelivered",
        type: "follow",
        timestampMs: 1610000000007,
        isRedelivery: true,
        userId: "U6",
        replyToken: null,
        message: null,
        postbackData: null,
      },
    ]);
  });

  it("skips events without a webhookEventId", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "follow",
          timestamp: 1610000000008,
          source: { type: "user", userId: "U7" },
        },
        {
          type: "follow",
          timestamp: 1610000000009,
          webhookEventId: "x".repeat(65),
          source: { type: "user", userId: "U8" },
        },
        {
          type: "follow",
          timestamp: 1610000000010,
          webhookEventId: "evt-ok",
          source: { type: "user", userId: "U9" },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-ok",
        type: "follow",
        timestampMs: 1610000000010,
        isRedelivery: false,
        userId: "U9",
        replyToken: null,
        message: null,
        postbackData: null,
      },
    ]);
  });

  it("truncates message text to 5000 characters", () => {
    const longText = "a".repeat(6000);
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "message",
          timestamp: 1610000000011,
          webhookEventId: "evt-long-text",
          source: { type: "user", userId: "U10" },
          message: { id: "msg-long", type: "text", text: longText },
        },
      ]),
    );

    expect(events[0]!.message).toEqual({
      id: "msg-long",
      kind: "text",
      text: "a".repeat(5000),
    });
    expect(events[0]!.message?.text).toHaveLength(5000);
  });

  it("throws when events is not an array", () => {
    expect(() => parseLineWebhook({ destination: "U1", events: {} })).toThrow(
      "invalid webhook body",
    );
    expect(() => parseLineWebhook({ destination: "U1" })).toThrow("invalid webhook body");
    expect(() => parseLineWebhook(null)).toThrow("invalid webhook body");
    expect(() => parseLineWebhook({ events: [] })).toThrow("invalid webhook body");
  });

  it("throws when there are more than 100 events", () => {
    const events = Array.from({ length: 101 }, (_, index) => ({
      type: "follow",
      timestamp: 1610000000000 + index,
      webhookEventId: `evt-${index}`,
      source: { type: "user", userId: "U11" },
    }));

    expect(() => parseLineWebhook(bodyWith(events))).toThrow("too many events");
  });

  it("accepts exactly 100 events", () => {
    const events = Array.from({ length: 100 }, (_, index) => ({
      type: "follow",
      timestamp: 1610000000000 + index,
      webhookEventId: `evt-${index}`,
      source: { type: "user", userId: "U12" },
    }));

    expect(parseLineWebhook(bodyWith(events)).events).toHaveLength(100);
  });

  it("maps unknown event types to other", () => {
    const { events } = parseLineWebhook(
      bodyWith([
        {
          type: "beacon",
          timestamp: 1610000000012,
          webhookEventId: "evt-beacon",
          source: { type: "user", userId: "U13" },
          message: { id: "ignored", type: "text", text: "ignored" },
          postback: { data: "ignored" },
        },
        {
          timestamp: 1610000000013,
          webhookEventId: "evt-no-type",
          source: { type: "user", userId: "U14" },
        },
      ]),
    );

    expect(events).toEqual([
      {
        webhookEventId: "evt-beacon",
        type: "other",
        timestampMs: 1610000000012,
        isRedelivery: false,
        userId: "U13",
        replyToken: null,
        message: null,
        postbackData: null,
      },
      {
        webhookEventId: "evt-no-type",
        type: "other",
        timestampMs: 1610000000013,
        isRedelivery: false,
        userId: "U14",
        replyToken: null,
        message: null,
        postbackData: null,
      },
    ]);
  });

  it("drops every field that is not part of the normalized shape", () => {
    const { events } = parseLineWebhook({
      destination: "U4af4980629",
      events: [
        {
          type: "message",
          mode: "active",
          timestamp: 1610000000014,
          webhookEventId: "evt-extra",
          deliveryContext: { isRedelivery: false, foo: "bar" },
          source: { type: "user", userId: "U15", extra: "field" },
          replyToken: "reply",
          message: {
            id: "msg-extra",
            type: "text",
            text: "hello",
            emojis: [{ index: 0, productId: "p", emojiId: "e" }],
            quoteToken: "quote",
          },
          webhookEventIdExtra: "nope",
        },
      ],
    });

    expect(events).toEqual([
      {
        webhookEventId: "evt-extra",
        type: "message",
        timestampMs: 1610000000014,
        isRedelivery: false,
        userId: "U15",
        replyToken: "reply",
        message: { id: "msg-extra", kind: "text", text: "hello" },
        postbackData: null,
      },
    ]);
    expect(events[0]!.message).toEqual({ id: "msg-extra", kind: "text", text: "hello" });
    expect(Object.keys(events[0]!).sort()).toEqual([
      "isRedelivery",
      "message",
      "postbackData",
      "replyToken",
      "timestampMs",
      "type",
      "userId",
      "webhookEventId",
    ]);
  });
});
