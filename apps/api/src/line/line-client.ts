/**
 * LINE Messaging API port. Business logic depends only on this interface, so the MOCK client used in
 * development/tests can be replaced by the LIVE client by configuration (LINE_PROVIDER), without code changes.
 */
export interface LineMessage {
  type: "text";
  text: string;
}

export interface LineSendResult {
  /** Provider accepted the request (HTTP 2xx). Acceptance is not delivery or reading (FR-08.12). */
  accepted: boolean;
  /** Controlled reason when not accepted. */
  reasonCode?: string;
  /** Provider request id (x-line-request-id) when available. */
  requestId?: string;
}

export interface LineClient {
  readonly mode: "MOCK" | "LIVE";
  /** Get Bot Info: validates the access token and returns the bot userId (destination of signed webhooks). */
  getBotInfo(accessToken: string): Promise<{ userId: string } | null>;
  reply(accessToken: string, replyToken: string, messages: LineMessage[]): Promise<LineSendResult>;
  push(
    accessToken: string,
    to: string,
    messages: LineMessage[],
    retryKey: string,
  ): Promise<LineSendResult>;
}

export const LINE_CLIENT = Symbol("LINE_CLIENT");

/**
 * MOCK provider (clearly labeled; never reported as live). Access tokens of the form `mock-token:<botUserId>` are
 * "valid" for that bot; anything else is rejected. Sent messages are kept in memory for tests.
 */
export class MockLineClient implements LineClient {
  readonly mode = "MOCK" as const;
  readonly sent: {
    kind: "reply" | "push";
    to: string;
    messages: LineMessage[];
    retryKey?: string;
  }[] = [];

  getBotInfo(accessToken: string): Promise<{ userId: string } | null> {
    const m = /^mock-token:(U[0-9a-f]{32})$/.exec(accessToken);
    return Promise.resolve(m?.[1] ? { userId: m[1] } : null);
  }

  reply(accessToken: string, replyToken: string, messages: LineMessage[]): Promise<LineSendResult> {
    if (!accessToken.startsWith("mock-token:"))
      return Promise.resolve({ accepted: false, reasonCode: "INVALID_TOKEN" });
    this.sent.push({ kind: "reply", to: replyToken, messages });
    return Promise.resolve({ accepted: true, requestId: `mock-${this.sent.length}` });
  }

  push(
    accessToken: string,
    to: string,
    messages: LineMessage[],
    retryKey: string,
  ): Promise<LineSendResult> {
    if (!accessToken.startsWith("mock-token:"))
      return Promise.resolve({ accepted: false, reasonCode: "INVALID_TOKEN" });
    // Same retry key → the provider treats it as the same request (LINE X-Line-Retry-Key semantics).
    if (!this.sent.some((s) => s.retryKey === retryKey))
      this.sent.push({ kind: "push", to, messages, retryKey });
    return Promise.resolve({ accepted: true, requestId: `mock-${retryKey}` });
  }
}

/** LIVE provider (api.line.me). Bounded timeout; never logs tokens or message text. Not exercised without credentials. */
export class LiveLineClient implements LineClient {
  readonly mode = "LIVE" as const;

  constructor(private readonly timeoutMs = 10_000) {}

  private async call(path: string, accessToken: string, body?: unknown, retryKey?: string) {
    return fetch(`https://api.line.me${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(retryKey ? { "X-Line-Retry-Key": retryKey } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async getBotInfo(accessToken: string): Promise<{ userId: string } | null> {
    try {
      const res = await this.call("/v2/bot/info", accessToken);
      if (!res.ok) return null;
      const json = (await res.json()) as { userId?: unknown };
      return typeof json.userId === "string" ? { userId: json.userId } : null;
    } catch {
      return null;
    }
  }

  private async send(
    path: string,
    accessToken: string,
    body: unknown,
    retryKey?: string,
  ): Promise<LineSendResult> {
    try {
      const res = await this.call(path, accessToken, body, retryKey);
      const requestId = res.headers.get("x-line-request-id") ?? undefined;
      // 409 with a retry key = already accepted earlier (idempotent retry).
      if (res.ok || (retryKey && res.status === 409))
        return { accepted: true, ...(requestId ? { requestId } : {}) };
      const reasonCode =
        res.status === 429
          ? "PROVIDER_RATE_LIMITED"
          : res.status === 401
            ? "INVALID_TOKEN"
            : `PROVIDER_HTTP_${res.status}`;
      return { accepted: false, reasonCode, ...(requestId ? { requestId } : {}) };
    } catch {
      return { accepted: false, reasonCode: "PROVIDER_UNREACHABLE" };
    }
  }

  reply(accessToken: string, replyToken: string, messages: LineMessage[]): Promise<LineSendResult> {
    return this.send("/v2/bot/message/reply", accessToken, { replyToken, messages });
  }

  push(
    accessToken: string,
    to: string,
    messages: LineMessage[],
    retryKey: string,
  ): Promise<LineSendResult> {
    return this.send("/v2/bot/message/push", accessToken, { to, messages }, retryKey);
  }
}
