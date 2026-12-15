import { TOOL_SPECS, parseToolArgs } from "./tools.js";
import type { ToolName } from "./tools.js";

const TOOL_NAMES: ToolName[] = [
  "search_products",
  "get_availability",
  "search_knowledge",
  "get_my_orders",
  "propose_order_draft",
  "request_handoff",
];

const MINIMAL_ARGS: Record<ToolName, Record<string, unknown>> = {
  search_products: { query: "lamp" },
  get_availability: { sku: "SKU-1" },
  search_knowledge: { query: "shipping policy" },
  get_my_orders: {},
  propose_order_draft: { items: [{ sku: "SKU-1", qty: 1 }] },
  request_handoff: { reason: "CUSTOMER_REQUEST" },
};

function parse(name: string, args: unknown) {
  return parseToolArgs(name, JSON.stringify(args));
}

function expectOk(name: string, raw: string) {
  const result = parseToolArgs(name, raw);
  if (!result.ok) throw new Error(`expected ${name} to accept ${raw}`);
  expect(result.ok).toBe(true);
  expect(result.name).toBe(name);
  return result.args;
}

function expectRejected(name: string, args: unknown) {
  expect(parse(name, args)).toEqual({ ok: false });
}

function specParameters(name: string): Record<string, unknown> {
  const spec = TOOL_SPECS.find((entry) => entry.name === name);
  if (!spec) throw new Error(`missing TOOL_SPECS entry for ${name}`);
  return spec.parameters;
}

function specProperties(name: string): Record<string, unknown> {
  const properties = specParameters(name).properties;
  return (typeof properties === "object" && properties !== null ? properties : {}) as Record<
    string,
    unknown
  >;
}

describe("parseToolArgs", () => {
  describe("valid tools with minimal arguments", () => {
    it.each(TOOL_NAMES)("accepts %s", (name) => {
      const args = expectOk(name, JSON.stringify(MINIMAL_ARGS[name]));
      expect(args).toEqual(MINIMAL_ARGS[name]);
    });

    it("returns the canonical tool name for every tool", () => {
      for (const name of TOOL_NAMES) {
        const result = parseToolArgs(name, JSON.stringify(MINIMAL_ARGS[name]));
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.name).toBe(name);
      }
    });

    it("trims strings before validating and returns the trimmed values", () => {
      const args = expectOk("search_products", JSON.stringify({ query: "  lamp  " }));
      expect(args.query).toBe("lamp");
    });
  });

  describe("unknown tool names", () => {
    it.each([
      "delete_everything",
      "Search_Products",
      "search_products ",
      " get_my_orders",
      "",
      "request_handoff_v2",
    ])("rejects %j", (name) => {
      expect(parse(name, {})).toEqual({ ok: false });
      expect(parseToolArgs(name, JSON.stringify(MINIMAL_ARGS.get_my_orders))).toEqual({
        ok: false,
      });
    });
  });

  describe("invalid JSON", () => {
    it.each(["{", "not json", "{'query':'lamp'}", "undefined", '{"query":}', "{} {}"])(
      "rejects %j",
      (raw) => {
        expect(parseToolArgs("search_products", raw)).toEqual({ ok: false });
        expect(parseToolArgs("get_my_orders", raw)).toEqual({ ok: false });
      },
    );

    it.each(["null", "[]", '"lamp"', "42", "true"])(
      "rejects valid JSON that is not an object: %s",
      (raw) => {
        expect(parseToolArgs("get_my_orders", raw)).toEqual({ ok: false });
      },
    );
  });

  describe("raw length limit", () => {
    it("accepts raw arguments of exactly 4000 characters", () => {
      const raw = "{}" + " ".repeat(3998);
      expect(raw).toHaveLength(4000);
      expect(parseToolArgs("get_my_orders", raw).ok).toBe(true);
    });

    it("rejects raw arguments longer than 4000 characters", () => {
      const raw = "{}" + " ".repeat(3999);
      expect(raw).toHaveLength(4001);
      expect(parseToolArgs("get_my_orders", raw)).toEqual({ ok: false });
    });

    it("rejects over-long raw strings before parsing them", () => {
      expect(parseToolArgs("get_my_orders", "x".repeat(4001))).toEqual({ ok: false });
    });

    it("rejects a padded query that pushes the payload past the limit", () => {
      const raw = JSON.stringify({ query: "a".repeat(100) }) + " ".repeat(3900);
      expect(raw.length).toBeGreaterThan(4000);
      expect(parseToolArgs("search_products", raw)).toEqual({ ok: false });
    });
  });

  describe("extra properties (strict schemas)", () => {
    it.each([
      ["search_products", { query: "lamp", limit: 5 }],
      ["search_products", { query: "lamp", storeId: "s1" }],
      ["get_availability", { sku: "SKU-1", store: "s1" }],
      ["search_knowledge", { query: "returns", topK: 3 }],
      ["get_my_orders", { extra: true }],
      ["get_my_orders", { customerId: "c1" }],
      ["propose_order_draft", { items: [{ sku: "SKU-1", qty: 1 }], note: "hi" }],
      ["propose_order_draft", { items: [{ sku: "SKU-1", qty: 1, price: 2 }] }],
      ["request_handoff", { reason: "RISK", priority: 1 }],
    ] as Array<[string, Record<string, unknown>]>)(
      "rejects extra properties on %s: %j",
      (name, args) => {
        expectRejected(name, args);
      },
    );
  });

  describe("SKU validation", () => {
    it.each(["A", "SKU-1", "abc.def_ghi-jkl", "0", "a".repeat(64)])(
      "accepts valid SKU %j",
      (sku) => {
        expect(parse("get_availability", { sku }).ok).toBe(true);
      },
    );

    it("accepts a SKU surrounded by whitespace because it is trimmed first", () => {
      const args = expectOk("get_availability", JSON.stringify({ sku: "  SKU-1  " }));
      expect(args.sku).toBe("SKU-1");
    });

    it.each([
      "",
      "   ",
      "SKU 1",
      "SKU#1",
      "SKU/1",
      "SKU+1",
      "SKU@1",
      "SKU:1",
      "Ä-1",
      "a".repeat(65),
    ])("rejects invalid SKU %j", (sku) => {
      expectRejected("get_availability", { sku });
      expectRejected("propose_order_draft", { items: [{ sku, qty: 1 }] });
    });

    it("rejects a non-string SKU", () => {
      expectRejected("get_availability", { sku: 123 });
    });
  });

  describe("propose_order_draft quantities", () => {
    it.each([1, 2, 50, 99])("accepts qty %i", (qty) => {
      expect(parse("propose_order_draft", { items: [{ sku: "SKU-1", qty }] }).ok).toBe(true);
    });

    it.each([0, -1, -99])("rejects qty %i as below 1", (qty) => {
      expectRejected("propose_order_draft", { items: [{ sku: "SKU-1", qty }] });
    });

    it.each([100, 101, 1000])("rejects qty %i as above 99", (qty) => {
      expectRejected("propose_order_draft", { items: [{ sku: "SKU-1", qty }] });
    });

    it.each([1.5, 0.5, 99.1])("rejects non-integer qty %f", (qty) => {
      expectRejected("propose_order_draft", { items: [{ sku: "SKU-1", qty }] });
    });

    it("rejects a string qty", () => {
      expectRejected("propose_order_draft", { items: [{ sku: "SKU-1", qty: "1" }] });
    });

    it("rejects a missing qty", () => {
      expectRejected("propose_order_draft", { items: [{ sku: "SKU-1" }] });
    });
  });

  describe("propose_order_draft items", () => {
    it("accepts exactly 10 distinct items", () => {
      const items = Array.from({ length: 10 }, (_, i) => ({ sku: `SKU-${i}`, qty: 1 }));
      expect(parse("propose_order_draft", { items }).ok).toBe(true);
    });

    it("rejects more than 10 items", () => {
      const items = Array.from({ length: 11 }, (_, i) => ({ sku: `SKU-${i}`, qty: 1 }));
      expectRejected("propose_order_draft", { items });
    });

    it("rejects an empty items array", () => {
      expectRejected("propose_order_draft", { items: [] });
    });

    it("rejects missing items", () => {
      expectRejected("propose_order_draft", {});
    });

    it("rejects items that are not an array", () => {
      expectRejected("propose_order_draft", { items: { sku: "SKU-1", qty: 1 } });
    });

    it("rejects duplicate SKUs that differ only by case", () => {
      expectRejected("propose_order_draft", {
        items: [
          { sku: "abc-1", qty: 1 },
          { sku: "ABC-1", qty: 2 },
        ],
      });
    });

    it("rejects exact duplicate SKUs", () => {
      expectRejected("propose_order_draft", {
        items: [
          { sku: "SKU-1", qty: 1 },
          { sku: "SKU-1", qty: 2 },
        ],
      });
    });

    it("rejects duplicates that become identical after trimming", () => {
      expectRejected("propose_order_draft", {
        items: [
          { sku: "SKU-1", qty: 1 },
          { sku: "  SKU-1  ", qty: 2 },
        ],
      });
    });

    it("accepts SKUs that differ by more than case", () => {
      const items = [
        { sku: "SKU-1", qty: 1 },
        { sku: "SKU-2", qty: 2 },
      ];
      expect(parse("propose_order_draft", { items }).ok).toBe(true);
    });
  });

  describe("query length limits", () => {
    it("accepts a search_products query of exactly 100 characters", () => {
      expect(parse("search_products", { query: "a".repeat(100) }).ok).toBe(true);
    });

    it("rejects a search_products query of 101 characters", () => {
      expectRejected("search_products", { query: "a".repeat(101) });
    });

    it("accepts a search_knowledge query of exactly 300 characters", () => {
      expect(parse("search_knowledge", { query: "a".repeat(300) }).ok).toBe(true);
    });

    it("rejects a search_knowledge query of 301 characters", () => {
      expectRejected("search_knowledge", { query: "a".repeat(301) });
    });

    it.each(["search_products", "search_knowledge"])("rejects an empty query on %s", (name) => {
      expectRejected(name, { query: "" });
    });

    it.each(["search_products", "search_knowledge"])(
      "rejects a whitespace-only query on %s",
      (name) => {
        expectRejected(name, { query: "   " });
      },
    );

    it.each(["search_products", "search_knowledge"])("rejects a missing query on %s", (name) => {
      expectRejected(name, {});
    });

    it.each(["search_products", "search_knowledge"])("rejects a non-string query on %s", (name) => {
      expectRejected(name, { query: 42 });
    });
  });

  describe("request_handoff reasons", () => {
    it.each([
      "CUSTOMER_REQUEST",
      "COMPLAINT",
      "REFUND_OR_DISPUTE",
      "UNKNOWN_ANSWER",
      "OUT_OF_SCOPE",
      "RISK",
    ])("accepts reason %s", (reason) => {
      expect(parse("request_handoff", { reason }).ok).toBe(true);
    });

    it.each(["", "OTHER", "customer_request", "COMPLAINT_", "REFUND", "UNKNOWN"])(
      "rejects invalid reason %j",
      (reason) => {
        expectRejected("request_handoff", { reason });
      },
    );

    it("rejects a missing reason", () => {
      expectRejected("request_handoff", {});
    });

    it("accepts an optional customerReported up to 500 characters", () => {
      const args = expectOk(
        "request_handoff",
        JSON.stringify({ reason: "COMPLAINT", customerReported: "x".repeat(500) }),
      );
      expect(args.customerReported).toHaveLength(500);
    });

    it("rejects customerReported longer than 500 characters", () => {
      expectRejected("request_handoff", {
        reason: "COMPLAINT",
        customerReported: "x".repeat(501),
      });
    });
  });

  describe("get_my_orders empty arguments", () => {
    it("treats an empty string as {}", () => {
      expect(parseToolArgs("get_my_orders", "")).toEqual({
        ok: true,
        name: "get_my_orders",
        args: {},
      });
    });

    it("accepts explicit {}", () => {
      expect(parseToolArgs("get_my_orders", "{}")).toEqual({
        ok: true,
        name: "get_my_orders",
        args: {},
      });
    });

    it("does not treat an empty string as {} for tools that require arguments", () => {
      expect(parseToolArgs("search_products", "")).toEqual({ ok: false });
      expect(parseToolArgs("request_handoff", "")).toEqual({ ok: false });
    });
  });
});

describe("TOOL_SPECS", () => {
  it("has one entry per tool", () => {
    expect(TOOL_SPECS).toHaveLength(TOOL_NAMES.length);
    expect(TOOL_SPECS.map((spec) => spec.name).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("has unique tool names", () => {
    const names = TOOL_SPECS.map((spec) => spec.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("describes every tool with a non-empty description", () => {
    for (const spec of TOOL_SPECS) {
      const description = spec.description;
      expect(typeof description).toBe("string");
      expect(description.length).toBeGreaterThan(0);
    }
  });

  it("gives every tool a JSON-schema object in parameters", () => {
    for (const spec of TOOL_SPECS) {
      const parameters = spec.parameters;
      expect(parameters).not.toBeNull();
      expect(typeof parameters).toBe("object");
      expect(Array.isArray(parameters)).toBe(false);
      expect(parameters.type).toBe("object");
      if ("properties" in parameters) {
        expect(typeof parameters.properties).toBe("object");
      }
    }
  });

  it("declares the expected arguments for each tool", () => {
    expect(Object.keys(specProperties("search_products"))).toContain("query");
    expect(Object.keys(specProperties("get_availability"))).toContain("sku");
    expect(Object.keys(specProperties("search_knowledge"))).toContain("query");
    expect(Object.keys(specProperties("propose_order_draft"))).toContain("items");
    expect(Object.keys(specProperties("request_handoff"))).toContain("reason");
    expect(Object.keys(specProperties("get_my_orders"))).toEqual([]);
  });

  it("lists every tool that parseToolArgs accepts", () => {
    const specNames = new Set<string>(TOOL_SPECS.map((spec) => spec.name));
    for (const name of TOOL_NAMES) {
      expect(specNames.has(name)).toBe(true);
    }
  });
});
