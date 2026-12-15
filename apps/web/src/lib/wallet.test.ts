import { describe, expect, it } from "vitest";
import { bahtText, signedBaht, validTopupSatang } from "./wallet";

describe("wallet helpers", () => {
  it("formats signed amounts", () => {
    expect(signedBaht(10000)).toBe("+100.00");
    expect(signedBaht(-150)).toBe("-1.50");
    expect(signedBaht(0)).toBe("0.00");
    expect(bahtText(-5)).toBe("-0.05");
    expect(bahtText(12345)).toBe("123.45");
  });
  it("bounds top-up amounts", () => {
    expect(validTopupSatang(99)).toBe(false);
    expect(validTopupSatang(100)).toBe(true);
    expect(validTopupSatang(10_000_000)).toBe(true);
    expect(validTopupSatang(10_000_001)).toBe(false);
    expect(validTopupSatang(null)).toBe(false);
  });
});
