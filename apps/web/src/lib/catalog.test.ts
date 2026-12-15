import { describe, expect, it } from "vitest";
import { buildVariants, parseOptions } from "./catalog";

describe("parseOptions", () => {
  it("parses pairs", () => expect(parseOptions("สี=แดง, ไซซ์=M")).toEqual({ สี: "แดง", ไซซ์: "M" }));
  it("allows empty", () => expect(parseOptions("")).toEqual({}));
  it("rejects malformed or duplicate", () => {
    expect(parseOptions("สีแดง")).toBeNull();
    expect(parseOptions("สี=")).toBeNull();
    expect(parseOptions("สี=แดง, สี=น้ำเงิน")).toBeNull();
  });
});

describe("buildVariants", () => {
  const row = { sku: "A", label: "", options: "", price: "250", stock: "5" };
  it("converts baht to satang", () => {
    expect(buildVariants([row])).toEqual({
      ok: true,
      variants: [{ sku: "A", label: "A", options: {}, priceMinor: 25000, initialStock: 5 }],
    });
  });
  it("rejects duplicates, bad price and bad stock", () => {
    expect(buildVariants([row, row]).ok).toBe(false);
    expect(buildVariants([{ ...row, price: "abc" }]).ok).toBe(false);
    expect(buildVariants([{ ...row, stock: "-1" }]).ok).toBe(false);
  });
});
