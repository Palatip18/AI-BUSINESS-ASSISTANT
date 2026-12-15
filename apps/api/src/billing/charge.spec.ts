import { chargeFor } from "./charge.js";

describe("chargeFor", () => {
  describe("non-positive units", () => {
    it("returns 0n for zero units", () => {
      expect(chargeFor(0n, 15n, 1000n)).toBe(0n);
    });

    it("returns 0n for negative units", () => {
      expect(chargeFor(-1n, 15n, 1000n)).toBe(0n);
      expect(chargeFor(-1000n, 15n, 1000n)).toBe(0n);
    });
  });

  describe("exact division", () => {
    it("charges exactly when units divide evenly into the rate", () => {
      expect(chargeFor(1000n, 15n, 1000n)).toBe(15n);
      expect(chargeFor(2000n, 15n, 1000n)).toBe(30n);
      expect(chargeFor(500n, 10n, 1000n)).toBe(5n);
    });

    it("charges nothing when the rate is zero", () => {
      expect(chargeFor(999n, 0n, 1000n)).toBe(0n);
      expect(chargeFor(10n ** 30n, 0n, 1000n)).toBe(0n);
    });
  });

  describe("rounding up fractional minor units", () => {
    it("rounds any fraction up to a whole minor unit", () => {
      expect(chargeFor(1n, 15n, 1000n)).toBe(1n);
      expect(chargeFor(2n, 15n, 1000n)).toBe(1n);
      expect(chargeFor(999n, 15n, 1000n)).toBe(15n);
      expect(chargeFor(1001n, 15n, 1000n)).toBe(16n);
    });

    it("rounds up by exactly one unit past a whole multiple", () => {
      expect(chargeFor(1000n, 15n, 1000n)).toBe(15n);
      expect(chargeFor(1001n, 15n, 1000n)).toBe(16n);
      expect(chargeFor(1999n, 15n, 1000n)).toBe(30n);
      expect(chargeFor(2001n, 15n, 1000n)).toBe(31n);
    });

    it("rounds up when a single unit costs less than one minor unit", () => {
      expect(chargeFor(1n, 1n, 1000n)).toBe(1n);
      expect(chargeFor(999n, 1n, 1000n)).toBe(1n);
      expect(chargeFor(1000n, 1n, 1000n)).toBe(1n);
      expect(chargeFor(1001n, 1n, 1000n)).toBe(2n);
    });
  });

  describe("invalid arguments", () => {
    it("throws RangeError when unitsPerPrice is zero", () => {
      expect(() => chargeFor(1000n, 15n, 0n)).toThrow(RangeError);
    });

    it("throws RangeError when unitsPerPrice is negative", () => {
      expect(() => chargeFor(1000n, 15n, -1n)).toThrow(RangeError);
    });

    it("throws RangeError when unitPriceMinor is negative", () => {
      expect(() => chargeFor(1000n, -15n, 1000n)).toThrow(RangeError);
    });

    it("throws before returning 0n for invalid rates even with zero units", () => {
      expect(() => chargeFor(0n, 15n, 0n)).toThrow(RangeError);
      expect(() => chargeFor(0n, -15n, 1000n)).toThrow(RangeError);
    });
  });

  describe("very large bigint values", () => {
    it("stays exact for huge units that divide evenly", () => {
      const units = 10n ** 30n;
      expect(chargeFor(units, 15n, 1000n)).toBe(15n * 10n ** 27n);
    });

    it("stays exact for huge units that need rounding up", () => {
      const units = 10n ** 30n + 1n;
      expect(chargeFor(units, 15n, 1000n)).toBe(15n * 10n ** 27n + 1n);
    });

    it("stays exact for huge unit prices", () => {
      const unitPriceMinor = 10n ** 40n;
      expect(chargeFor(3n, unitPriceMinor, 1n)).toBe(3n * unitPriceMinor);
    });
  });
});
