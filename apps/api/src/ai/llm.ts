/**
 * Chat model port with tool calling (FR-04.01/04). Business logic sees only this interface. Usage is what the
 * provider reports. The MOCK model is a deterministic rule-based stand-in for development and tests; it is
 * labelled MOCK everywhere and is never used in production (env validation enforces AI_PROVIDER=live).
 */
import { randomUUID } from "node:crypto";
import { EmbeddingIndeterminateError, EmbeddingRejectedError } from "./embedding.js";

export {
  EmbeddingIndeterminateError as LlmIndeterminateError,
  EmbeddingRejectedError as LlmRejectedError,
};

export interface ToolCall {
  id: string;
  name: string;
  /** JSON text produced by the model: untrusted, validated by the server before use. */
  arguments: string;
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: { inputTokens: number; outputTokens: number };
  providerCallId: string | null;
}

export interface LlmProvider {
  readonly mode: "MOCK" | "LIVE";
  readonly provider: string;
  readonly model: string;
  chat(
    messages: ChatMessage[],
    tools: ToolSpec[],
    opts: { maxOutputTokens: number; signal?: AbortSignal },
  ): Promise<ChatResult>;
}

export const LLM_PROVIDER = Symbol("LLM_PROVIDER");

const DATA_OPEN = "<<<DATA";

/**
 * Deterministic MOCK model. It reads only the latest customer message and the tool results, and follows fixed
 * rules (keywords → one tool → a templated answer). It exists to exercise the agent loop, tools, billing, limits
 * and safety checks without a provider; it does not understand language.
 */
export class MockLlmProvider implements LlmProvider {
  readonly mode = "MOCK" as const;
  readonly provider = "mock";
  readonly model = "mock-rule-chat-v1";
  calls = 0;
  failNext: "REJECTED" | "INDETERMINATE" | null = null;
  /** Test hook: force the model to request this tool call (e.g. to test argument validation). */
  forceToolCall: { name: string; arguments: string } | null = null;
  /** Test hook: always request a knowledge search (to prove the agent's round/call limits). */
  loopTools = false;

  chat(messages: ChatMessage[]): Promise<ChatResult> {
    this.calls += 1;
    const fail = this.failNext;
    this.failNext = null;
    if (fail === "REJECTED") return Promise.reject(new EmbeddingRejectedError("MOCK_REJECTED"));
    if (fail === "INDETERMINATE")
      return Promise.reject(new EmbeddingIndeterminateError("MOCK_TIMEOUT"));
    const inputTokens = messages.reduce((s, m) => s + [...(m.content ?? "")].length, 0);
    const done = (content: string | null, toolCalls: ToolCall[] = []): Promise<ChatResult> =>
      Promise.resolve({
        content,
        toolCalls,
        usage: { inputTokens, outputTokens: [...(content ?? "")].length + toolCalls.length * 20 },
        providerCallId: `mock-chat-${randomUUID()}`,
      });

    if (messages[0]?.role === "system" && messages[0].content.startsWith("REPORT_NARRATIVE")) {
      // MOCK report summary built only from the supplied figures (exercises number validation).
      const user = messages.find((m) => m.role === "user")?.content ?? "{}";
      let f: Record<string, number | string> = {};
      try {
        f = JSON.parse(user.replace(/^<<<DATA\s*/, "").replace(/\s*DATA>>>$/, "")) as Record<
          string,
          number | string
        >;
      } catch {
        /* empty */
      }
      return done(
        `สรุปวันที่ ${String(f.businessDate)}: ยืนยันชำระ ${String(f.confirmedPayments)} รายการ ` +
          `ยอดสินค้า ${String(f.merchandiseBaht)} บาท ค่าส่ง ${String(f.shippingBaht)} บาท ` +
          `รอจัดส่ง ${String(f.readyToShip)} คำสั่งซื้อ`,
      );
    }
    if (this.loopTools) {
      return done(null, [
        { id: `call-${this.calls}`, name: "search_knowledge", arguments: '{"query":"loop"}' },
      ]);
    }
    const forced = this.forceToolCall;
    if (forced) {
      this.forceToolCall = null;
      return done(null, [{ id: `call-${this.calls}`, ...forced }]);
    }
    const last = messages[messages.length - 1]!;
    if (last.role === "tool") return done(this.answerFrom(messages));

    const userMsgs = messages.filter((m) => m.role === "user");
    const text = (userMsgs[userMsgs.length - 1]?.content ?? "").split(DATA_OPEN)[0]!.trim();
    const call = (name: string, args: object) =>
      done(null, [{ id: `call-${this.calls}`, name, arguments: JSON.stringify(args) }]);
    const order = /สั่ง\s+([A-Za-z0-9._-]+)\s+(\d{1,3})/.exec(text);
    if (order)
      return call("propose_order_draft", { items: [{ sku: order[1], qty: Number(order[2]) }] });
    if (/พนักงาน|คุยกับคน|ร้องเรียน|คืนเงิน|เสียหาย/.test(text)) {
      return call("request_handoff", {
        reason: "CUSTOMER_REQUEST",
        customerReported: text.slice(0, 300),
      });
    }
    if (/สถานะ|ออเดอร์|คำสั่งซื้อ|พัสดุ/.test(text)) return call("get_my_orders", {});
    if (/ราคา|มีขาย|สต็อก|เหลือ|สินค้า/.test(text))
      return call("search_products", { query: text.slice(0, 100) });
    return call("search_knowledge", { query: text.slice(0, 300) });
  }

  private answerFrom(messages: ChatMessage[]): string {
    const tool = messages[messages.length - 1] as { content: string };
    const assistant = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" && m.toolCalls?.length) as
      { toolCalls: ToolCall[] } | undefined;
    const name = assistant?.toolCalls[0]?.name;
    let result: Record<string, unknown> = {};
    try {
      result = JSON.parse(
        tool.content.replace(/^<<<DATA\s*/, "").replace(/\s*DATA>>>$/, ""),
      ) as Record<string, unknown>;
    } catch {
      /* fall through */
    }
    if (result.error) return "ขออภัย ระบบยังทำรายการนี้ไม่ได้ ขอให้พนักงานช่วยตรวจสอบนะคะ";
    switch (name) {
      case "search_knowledge": {
        const chunks = (result.chunks as { content: string }[] | undefined) ?? [];
        return chunks.length
          ? `ข้อมูลจากร้าน: ${chunks[0]!.content.slice(0, 300)}`
          : "ขออภัย ยังไม่มีข้อมูลเรื่องนี้ในร้าน รบกวนระบุรายละเอียดเพิ่ม หรือพิมพ์ว่า 'คุยกับพนักงาน' ได้เลยค่ะ";
      }
      case "search_products": {
        const items =
          (result.products as {
            name: string;
            variants: { sku: string; priceText: string; available: number }[];
          }[]) ?? [];
        if (!items.length) return "ขออภัย ไม่พบสินค้าที่ตรงกับที่ถามค่ะ";
        return items
          .slice(0, 3)
          .map(
            (p) =>
              `${p.name}: ${p.variants.map((v) => `${v.sku} ${v.priceText} (พร้อมขาย ${v.available})`).join(", ")}`,
          )
          .join("\n");
      }
      case "get_my_orders": {
        const orders = (result.orders as { number: string; state: string }[]) ?? [];
        return orders.length
          ? orders.map((o) => `${o.number}: ${o.state}`).join("\n")
          : "ยังไม่พบคำสั่งซื้อของคุณค่ะ";
      }
      case "propose_order_draft":
        return "สรุปรายการด้านล่างค่ะ กรุณาตรวจสอบก่อนยืนยัน";
      case "request_handoff":
        return "ส่งเรื่องให้พนักงานแล้วค่ะ พนักงานจะติดต่อกลับโดยเร็ว";
      default:
        return "ขออภัย ยังตอบเรื่องนี้ไม่ได้ค่ะ";
    }
  }
}

interface OpenAiToolCall {
  id: string;
  function: { name: string; arguments: string };
}

/**
 * LIVE OpenAI Chat Completions with tools. Requires OPENAI_API_KEY. NOT exercised: no key has been provided, so
 * no live call has been made or tested. The model name must be confirmed by the Owner before go-live (cost).
 */
export class OpenAiLlmProvider implements LlmProvider {
  readonly mode = "LIVE" as const;
  readonly provider = "openai";

  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async chat(
    messages: ChatMessage[],
    tools: ToolSpec[],
    opts: { maxOutputTokens: number; signal?: AbortSignal },
  ): Promise<ChatResult> {
    const body = {
      model: this.model,
      max_completion_tokens: opts.maxOutputTokens,
      messages: messages.map((m) =>
        m.role === "tool"
          ? { role: "tool", tool_call_id: m.toolCallId, content: m.content }
          : m.role === "assistant"
            ? {
                role: "assistant",
                content: m.content,
                ...(m.toolCalls?.length
                  ? {
                      tool_calls: m.toolCalls.map((c) => ({
                        id: c.id,
                        type: "function",
                        function: { name: c.name, arguments: c.arguments },
                      })),
                    }
                  : {}),
              }
            : { role: m.role, content: m.content },
      ),
      tools: tools.map((t) => ({ type: "function", function: t })),
    };
    let res: Response;
    try {
      res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: opts.signal ?? AbortSignal.timeout(20_000),
      });
    } catch {
      throw new EmbeddingIndeterminateError("NETWORK_OR_TIMEOUT");
    }
    if (res.status >= 400 && res.status < 500)
      throw new EmbeddingRejectedError(`HTTP_${res.status}`);
    if (!res.ok) throw new EmbeddingIndeterminateError(`HTTP_${res.status}`);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string | null; tool_calls?: OpenAiToolCall[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const msg = json.choices?.[0]?.message;
    if (
      !msg ||
      typeof json.usage?.prompt_tokens !== "number" ||
      typeof json.usage.completion_tokens !== "number"
    ) {
      throw new EmbeddingIndeterminateError("MALFORMED_RESPONSE");
    }
    return {
      content: msg.content ?? null,
      toolCalls: (msg.tool_calls ?? []).map((c) => ({
        id: c.id,
        name: c.function.name,
        arguments: c.function.arguments,
      })),
      usage: { inputTokens: json.usage.prompt_tokens, outputTokens: json.usage.completion_tokens },
      providerCallId: res.headers.get("x-request-id"),
    };
  }
}
