import { describe, expect, it } from "vitest";
import { evidenceError, parseQty, stateLabel } from "./orders";

describe("orders helpers", () => {
  it("labels states in Thai and falls back to the raw value", () => {
    expect(stateLabel("RESERVED_WAITING_PAYMENT")).toBe("จองแล้ว รอชำระ");
    expect(stateLabel("OTHER")).toBe("OTHER");
  });
  it("parses positive integer quantities only", () => {
    expect(parseQty(" 2 ")).toBe(2);
    expect(parseQty("0")).toBeNull();
    expect(parseQty("1.5")).toBeNull();
    expect(parseQty("-1")).toBeNull();
    expect(parseQty("")).toBeNull();
  });
  it("validates evidence file type and size", () => {
    expect(evidenceError({ type: "image/png", size: 100 })).toBeNull();
    expect(evidenceError({ type: "text/plain", size: 100 })).not.toBeNull();
    expect(evidenceError({ type: "application/pdf", size: 6 * 1024 * 1024 })).not.toBeNull();
  });
});
