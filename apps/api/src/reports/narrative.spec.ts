import { localNow, narrativeNumbersValid, type ReportMetrics } from "./reports.service.js";

const m: ReportMetrics = {
  businessDate: "2026-12-15",
  timezone: "Asia/Bangkok",
  confirmedPayments: 3,
  paidOrders: 3,
  itemsSold: 7,
  paidMinor: 125_000,
  merchandiseMinor: 110_000,
  shippingMinor: 15_000,
  unpaidOrders: 2,
  unpaidMinor: 40_000,
  shippedOrders: 1,
  readyToShip: 4,
  waitingAddress: 0,
  openCases: 1,
  paymentsToReview: 0,
};

describe("report narrative validation (FR-08.06)", () => {
  it("accepts text that only uses computed figures and the business date", () => {
    expect(
      narrativeNumbersValid(
        "สรุปวันที่ 2026-12-15: ยืนยันชำระ 3 รายการ ยอดสินค้า 1,100.00 บาท ค่าส่ง 150 บาท รอจัดส่ง 4",
        m,
      ),
    ).toBe(true);
  });
  it("rejects any invented or recomputed number", () => {
    expect(narrativeNumbersValid("ยอดรวม 1,250.50 บาท", m)).toBe(false);
    expect(narrativeNumbersValid("เติบโต 12% จากเมื่อวาน 99 รายการ", m)).toBe(false);
  });
  it("computes the local business date in the store time zone", () => {
    expect(localNow(new Date("2026-12-15T18:30:00Z"), "Asia/Bangkok")).toEqual({
      date: "2026-12-16",
      minutes: 90,
    });
  });
});
