export type OrderState =
  | "DRAFT"
  | "WAITING_VARIANT"
  | "RESERVED_WAITING_PAYMENT"
  | "PAID_WAITING_ADDRESS"
  | "READY_TO_SHIP"
  | "SHIPPED"
  | "COMPLETED"
  | "CANCELLED"
  | "EXPIRED";

export const STATE_LABELS: Record<OrderState, string> = {
  DRAFT: "ร่าง",
  WAITING_VARIANT: "รอข้อมูลตัวเลือก",
  RESERVED_WAITING_PAYMENT: "จองแล้ว รอชำระ",
  PAID_WAITING_ADDRESS: "ชำระแล้ว รอที่อยู่",
  READY_TO_SHIP: "พร้อมส่ง",
  SHIPPED: "ส่งแล้ว",
  COMPLETED: "สำเร็จ",
  CANCELLED: "ยกเลิก",
  EXPIRED: "หมดเวลาจอง",
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state as OrderState] ?? state;
}

export const PAYMENT_LABELS: Record<string, string> = {
  PENDING_VERIFICATION: "รอตรวจสอบ",
  CONFIRMED: "ยืนยันแล้ว",
  REJECTED: "ปฏิเสธ",
};

export type OrderListItem = {
  id: string;
  number: string;
  state: OrderState;
  totalMinor: number;
  createdAt: string;
  customer: { id: string; displayName: string };
  issue: boolean;
};

export type Order = {
  id: string;
  number: string;
  state: OrderState;
  version: number;
  createdAt: string;
  customer: { id: string; displayName: string };
  shippingMinor: number;
  totalMinor: number;
  address: { recipientName: string; phone: string; address: string } | null;
  items: {
    id: string;
    variantId: string;
    sku: string;
    name: string;
    salesUnit: string;
    unitPriceMinor: number;
    qty: number;
    reservation: { state: string; expiresAt: string | null; qty: number } | null;
  }[];
  quote: {
    subtotalMinor: number;
    shippingMinor: number;
    totalMinor: number;
    summaryHash: string;
    shippingConfigured: boolean;
  } | null;
  payments: {
    id: string;
    status: string;
    amountMinor: number | null;
    reference: string | null;
    evidenceId: string | null;
    reviewReason: string | null;
    confirmedAt: string | null;
    createdAt: string;
  }[];
  shipping: {
    carrier: string | null;
    trackingCode: string | null;
    status: string;
    shippedAt: string | null;
    completedAt: string | null;
  } | null;
  cases: {
    id: string;
    category: string;
    status: string;
    reason: string | null;
    createdAt: string;
  }[];
  issue: boolean;
  events: { type: string; oldState: string | null; newState: string | null; createdAt: string }[];
};

/** Parse a positive integer quantity (1..99999). Returns null if invalid. */
export function parseQty(input: string): number | null {
  const t = input.trim();
  if (!/^\d{1,5}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

export const ALLOWED_EVIDENCE_TYPES = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;

export function evidenceError(file: { type: string; size: number }): string | null {
  if (!ALLOWED_EVIDENCE_TYPES.includes(file.type)) return "รองรับเฉพาะไฟล์ PNG, JPEG, WebP หรือ PDF";
  if (file.size > MAX_EVIDENCE_BYTES) return "ไฟล์ต้องมีขนาดไม่เกิน 5 MB";
  return null;
}
