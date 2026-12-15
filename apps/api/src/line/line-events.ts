/**
 * Hand-rolled parser for LINE Messaging API webhook payloads.
 *
 * The goal is a small, dependency-free normalization layer: the raw webhook
 * body goes in, a `{ destination, events }` shape with a fixed set of fields
 * comes out. Anything malformed at the top level is a hard error; a single
 * malformed event is simply dropped so one bad entry cannot poison a batch.
 */

export type NormalizedEvent = {
  webhookEventId: string;
  type: "message" | "follow" | "unfollow" | "postback" | "other";
  timestampMs: number;
  isRedelivery: boolean;
  userId: string | null;
  replyToken: string | null;
  message: {
    id: string;
    kind: "text" | "image" | "other";
    text: string | null;
  } | null;
  postbackData: string | null;
};

const MAX_EVENTS = 100;
const MAX_WEBHOOK_EVENT_ID_LENGTH = 64;
const MAX_TEXT_LENGTH = 5000;
const MAX_POSTBACK_DATA_LENGTH = 300;

const KNOWN_EVENT_TYPES = new Set<NormalizedEvent["type"]>([
  "message",
  "follow",
  "unfollow",
  "postback",
]);

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function truncate(value: string | null, maxLength: number): string | null {
  if (value === null) return null;
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

function normalizeType(value: unknown): NormalizedEvent["type"] {
  return typeof value === "string" && KNOWN_EVENT_TYPES.has(value as NormalizedEvent["type"])
    ? (value as NormalizedEvent["type"])
    : "other";
}

function normalizeMessage(raw: unknown): NormalizedEvent["message"] {
  if (!isObject(raw)) return null;

  const id = asStringOrNull(raw.id);
  if (id === null) return null;

  if (raw.type === "text") {
    return {
      id,
      kind: "text",
      text: truncate(asStringOrNull(raw.text), MAX_TEXT_LENGTH),
    };
  }

  if (raw.type === "image") {
    return { id, kind: "image", text: null };
  }

  return { id, kind: "other", text: null };
}

function normalizeEvent(raw: unknown): NormalizedEvent | null {
  if (!isObject(raw)) return null;

  const webhookEventId = raw.webhookEventId;
  if (
    typeof webhookEventId !== "string" ||
    webhookEventId.length === 0 ||
    webhookEventId.length > MAX_WEBHOOK_EVENT_ID_LENGTH
  ) {
    return null;
  }

  // A timestamp is part of the minimal identity of an event; without a usable
  // one the event cannot be placed on a timeline, so drop it.
  const timestamp = raw.timestamp;
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return null;

  const type = normalizeType(raw.type);

  const deliveryContext = raw.deliveryContext;
  const isRedelivery =
    isObject(deliveryContext) && typeof deliveryContext.isRedelivery === "boolean"
      ? deliveryContext.isRedelivery
      : false;

  const source = raw.source;
  const userId =
    isObject(source) && source.type === "user" && typeof source.userId === "string"
      ? source.userId
      : null;

  let message: NormalizedEvent["message"] = null;
  if (type === "message") {
    message = normalizeMessage(raw.message);
  }

  let postbackData: string | null = null;
  if (type === "postback" && isObject(raw.postback)) {
    postbackData = truncate(asStringOrNull(raw.postback.data), MAX_POSTBACK_DATA_LENGTH);
  }

  return {
    webhookEventId,
    type,
    timestampMs: timestamp,
    isRedelivery,
    userId,
    replyToken: asStringOrNull(raw.replyToken),
    message,
    postbackData,
  };
}

export function parseLineWebhook(body: unknown): {
  destination: string;
  events: NormalizedEvent[];
} {
  if (!isObject(body)) {
    throw new Error("invalid webhook body");
  }

  const { destination, events } = body;

  if (typeof destination !== "string" || !Array.isArray(events)) {
    throw new Error("invalid webhook body");
  }

  if (events.length > MAX_EVENTS) {
    throw new Error("too many events");
  }

  const normalized: NormalizedEvent[] = [];
  for (const raw of events) {
    const event = normalizeEvent(raw);
    if (event !== null) normalized.push(event);
  }

  return { destination, events: normalized };
}
