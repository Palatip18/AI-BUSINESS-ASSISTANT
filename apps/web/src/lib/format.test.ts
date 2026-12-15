import { describe, expect, it } from "vitest";
import { bahtToSatang, safeNext, satangToBaht } from "./format";

describe("bahtToSatang", () => {
  it("converts exactly", () => {
    expect(bahtToSatang("12.5")).toBe(1250);
    expect(bahtToSatang("50")).toBe(5000);
    expect(bahtToSatang("0.07")).toBe(7);
    expect(bahtToSatang("19.99")).toBe(1999);
    expect(bahtToSatang("1.1")).toBe(110);
  });
  it("rejects invalid input", () => {
    for (const v of ["", "abc", "1.234", "-1", "1e3", ".5", "1,5"])
      expect(bahtToSatang(v)).toBeNull();
  });
});

describe("satangToBaht", () => {
  it("formats", () => {
    expect(satangToBaht(5000)).toBe("50.00");
    expect(satangToBaht(7)).toBe("0.07");
    expect(satangToBaht(1250)).toBe("12.50");
  });
});

describe("safeNext", () => {
  it("accepts relative paths", () => {
    expect(safeNext("/invite?token=abc")).toBe("/invite?token=abc");
  });
  it("rejects external or malformed", () => {
    for (const v of ["//evil.com", "https://evil.com", "evil", "/\\evil.com", "", null, undefined])
      expect(safeNext(v)).toBe("/");
  });
});
