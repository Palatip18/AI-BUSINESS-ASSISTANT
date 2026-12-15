import { describe, expect, it } from "vitest";
import { costText, rateText, UNKNOWN_COST, windowFromParams } from "./dashboard";

describe("dashboard helpers", () => {
  it("shows no-data for null rate", () => {
    expect(rateText(null)).toBe("ไม่มีข้อมูล");
    expect(rateText(0.5)).toContain("50");
  });
  it("never shows UNKNOWN cost as zero", () => {
    expect(costText({ valueStatus: "UNKNOWN", amountMinor: 0, currency: "THB" })).toBe(
      UNKNOWN_COST,
    );
    expect(costText({ valueStatus: "ACTUAL", amountMinor: null, currency: "THB" })).toBe(
      UNKNOWN_COST,
    );
    expect(costText({ valueStatus: "ACTUAL", amountMinor: 1250, currency: "USD" })).toBe(
      "12.50 USD",
    );
  });
  it("builds a default 7 day window and clamps future end", () => {
    const now = new Date("2026-12-15T05:00:00Z");
    const w = windowFromParams({}, now);
    expect(w.to).toBe("2026-12-15");
    expect(w.from).toBe("2026-12-08");
    const c = windowFromParams({ from: "2026-12-01", to: "2026-12-31" }, now);
    expect(new URLSearchParams(c.query).get("to")).toBe(now.toISOString());
  });
});
