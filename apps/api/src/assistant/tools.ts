import { z } from "zod";
import type { ToolSpec } from "../ai/llm.js";

/**
 * Narrow tool set (FR-04.04). Store, customer and conversation are bound by the server, never taken from the
 * model. Arguments are untrusted model output and are validated strictly before use.
 */
const schemas = {
  search_products: z.object({ query: z.string().trim().min(1).max(100) }).strict(),
  get_availability: z
    .object({
      sku: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9._-]{1,64}$/),
    })
    .strict(),
  search_knowledge: z.object({ query: z.string().trim().min(1).max(300) }).strict(),
  get_my_orders: z.object({}).strict(),
  propose_order_draft: z
    .object({
      items: z
        .array(
          z
            .object({
              sku: z
                .string()
                .trim()
                .regex(/^[A-Za-z0-9._-]{1,64}$/),
              qty: z.number().int().min(1).max(99),
            })
            .strict(),
        )
        .min(1)
        .max(10)
        .refine((items) => new Set(items.map((i) => i.sku.toUpperCase())).size === items.length),
    })
    .strict(),
  request_handoff: z
    .object({
      reason: z.enum([
        "CUSTOMER_REQUEST",
        "COMPLAINT",
        "REFUND_OR_DISPUTE",
        "UNKNOWN_ANSWER",
        "OUT_OF_SCOPE",
        "RISK",
      ]),
      customerReported: z.string().trim().max(500).optional(),
    })
    .strict(),
} as const;

export type ToolName = keyof typeof schemas;

export const TOOL_SPECS: ToolSpec[] = (Object.keys(schemas) as ToolName[]).map((name) => {
  const descriptions: Record<ToolName, string> = {
    search_products:
      "Search the store's active products by name, category or SKU. Returns live prices and available stock.",
    get_availability: "Get the live price and available stock of one SKU.",
    search_knowledge:
      "Search the store's approved knowledge (policies, FAQs). Returns reference excerpts or NO_MATCH.",
    get_my_orders: "List this customer's recent orders with status and shipping.",
    propose_order_draft:
      "Create or update this conversation's draft order. Does not reserve stock; the server sends the summary and the customer must confirm.",
    request_handoff:
      "Hand the conversation to store staff (complaints, disputes, refunds, unknown or out-of-scope requests).",
  };
  return {
    name,
    description: descriptions[name],
    parameters: z.toJSONSchema(schemas[name]),
  };
});

export function parseToolArgs(
  name: string,
  raw: string,
): { ok: true; name: ToolName; args: Record<string, unknown> } | { ok: false } {
  if (!(name in schemas) || raw.length > 4000) return { ok: false };
  let json: unknown;
  try {
    json = JSON.parse(raw || "{}");
  } catch {
    return { ok: false };
  }
  const r = schemas[name as ToolName].safeParse(json);
  return r.success ? { ok: true, name: name as ToolName, args: r.data } : { ok: false };
}
