import { satangToBaht } from "./format";

export const SIM_LABEL = "เครดิตจำลองสำหรับสาธิต ไม่ใช่เงินจริง";

export const LEDGER_KIND_LABELS: Record<string, string> = {
  TOPUP: "เติมเครดิต",
  HOLD: "กันวงเงิน",
  HOLD_RELEASE: "คืนวงเงิน",
  CHARGE: "หักค่าบริการ",
  CORRECTION: "ปรับปรุง",
};

export const CATEGORY_LABELS: Record<string, string> = {
  LLM_INPUT_TOKENS: "โทเค็นอินพุต LLM",
  LLM_OUTPUT_TOKENS: "โทเค็นเอาต์พุต LLM",
  EMBEDDING_TOKENS: "โทเค็น Embedding",
  IMAGE_PROCESSING: "ประมวลผลรูปภาพ",
  SLIP_CHECK: "ตรวจสลิป",
};

export const TOPUP_STATE_LABELS: Record<string, string> = {
  PENDING: "รอดำเนินการ",
  PENDING_REVIEW: "รอตรวจสอบ",
  CONFIRMED: "สำเร็จ",
  APPROVED: "อนุมัติแล้ว",
  REJECTED: "ปฏิเสธ",
  EXPIRED: "หมดอายุ",
};

export const TOPUP_MODE_LABELS: Record<string, string> = {
  SIMULATED_TRANSFER: "โอนจำลอง (รอแพลตฟอร์มอนุมัติ)",
  SIMULATED_QR: "QR จำลอง",
};

export const label = (map: Record<string, string>, key: string) => map[key] ?? key;

/** Satang to baht with a leading + or - sign; zero has no sign. */
export function signedBaht(satang: number): string {
  if (satang === 0) return "0.00";
  const abs = satangToBaht(Math.abs(satang));
  return `${satang > 0 ? "+" : "-"}${abs}`;
}

/** Baht text for any integer satang, including negatives. */
export function bahtText(satang: number): string {
  return satang < 0 ? `-${satangToBaht(-satang)}` : satangToBaht(satang);
}

/** Only the allowed top-up range: 1.00 to 100,000.00 baht. */
export function validTopupSatang(satang: number | null): satang is number {
  return satang !== null && satang >= 100 && satang <= 10_000_000;
}
