import { computeQuote, type QuoteLine } from "./quote.js";

const lines: QuoteLine[] = [
  { variantId: "b", sku: "MUG", unitPriceMinor: 15900n, qty: 2 },
  { variantId: "a", sku: "TEE", unitPriceMinor: 29900n, qty: 1 },
];

describe("computeQuote (integer satang)", () => {
  it("adds the configured per-order shipping fee", () => {
    const q = computeQuote("o", 1, lines, {
      shippingFeeMinor: 5000n,
      freeShippingMinSubtotalMinor: null,
    });
    expect(q).toMatchObject({ subtotalMinor: 61700n, shippingMinor: 5000n, totalMinor: 66700n });
  });

  it("waives shipping when the subtotal is at least the threshold (inclusive)", () => {
    const at = computeQuote("o", 1, lines, {
      shippingFeeMinor: 5000n,
      freeShippingMinSubtotalMinor: 61700n,
    });
    const below = computeQuote("o", 1, lines, {
      shippingFeeMinor: 5000n,
      freeShippingMinSubtotalMinor: 61701n,
    });
    expect(at.shippingMinor).toBe(0n);
    expect(below.shippingMinor).toBe(5000n);
  });

  it("treats 0 as configured free shipping and null as not configured", () => {
    expect(
      computeQuote("o", 1, lines, { shippingFeeMinor: 0n, freeShippingMinSubtotalMinor: null })
        .shippingMinor,
    ).toBe(0n);
    const unknown = computeQuote("o", 1, lines, {
      shippingFeeMinor: null,
      freeShippingMinSubtotalMinor: null,
    });
    expect(unknown).toMatchObject({ shippingMinor: null, totalMinor: 61700n });
  });

  it("binds the hash to order, version, lines and amounts but not line order", () => {
    const s = { shippingFeeMinor: 5000n, freeShippingMinSubtotalMinor: null };
    const base = computeQuote("o", 1, lines, s).summaryHash;
    expect(computeQuote("o", 1, [...lines].reverse(), s).summaryHash).toBe(base);
    expect(computeQuote("o", 2, lines, s).summaryHash).not.toBe(base);
    expect(computeQuote("p", 1, lines, s).summaryHash).not.toBe(base);
    expect(computeQuote("o", 1, [{ ...lines[0]!, qty: 3 }, lines[1]!], s).summaryHash).not.toBe(
      base,
    );
    expect(computeQuote("o", 1, lines, { ...s, shippingFeeMinor: 4000n }).summaryHash).not.toBe(
      base,
    );
  });

  it("stays exact for large amounts (no floating point)", () => {
    const big = computeQuote(
      "o",
      1,
      [{ variantId: "x", sku: "X", unitPriceMinor: 9_999_999_999n, qty: 1000 }],
      {
        shippingFeeMinor: 1n,
        freeShippingMinSubtotalMinor: null,
      },
    );
    expect(big.totalMinor).toBe(9_999_999_999_001n);
  });
});
