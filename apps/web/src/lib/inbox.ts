import { satangToBaht } from "./format";

export type MessageView = {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  senderType: "CUSTOMER" | "AI" | "STAFF";
  body: string;
  kind: string;
  deliveryStatus: string | null;
  orderId: string | null;
  createdAt: string;
};
export type CaseView = {
  id: string;
  category: string;
  reason: string;
  customerReported: string | null;
  verifiedSummary: string | null;
  status: "OPEN" | "RESOLVED" | string;
  createdAt: string;
};
export type RunView = {
  id: string;
  status: string;
  model: string | null;
  outcome: string | null;
  errorCode: string | null;
  triggerMessageId: string | null;
  startedAt: string;
  finishedAt: string | null;
  aiRunSourceAsRuns: {
    rank: number;
    similarity: number;
    knowledgeVersion: number | null;
    chunk: { id: string; item: { id: string; title: string } | null } | null;
  }[];
  aiToolTraceAsRuns: { sequence: number; toolName: string; outcome: string }[];
  usage: { provider: string; model: string; status: string; chargeMinor: number | string | null }[];
};
export type ConversationList = {
  aiEnabled: boolean;
  total: number;
  items: {
    id: string;
    status: string;
    takeover: boolean;
    updatedAt: string;
    customer: { id: string; displayName: string | null };
    lastMessage: { body: string; direction: string; senderType: string; createdAt: string } | null;
    openCases: number;
  }[];
};
export type ConversationDetail = {
  conversation: {
    id: string;
    status: string;
    takeover: boolean;
    customer: { id: string; displayName: string | null };
  };
  messages: MessageView[];
  cases: CaseView[];
  runs: RunView[];
};
export type SupportCase = CaseView & {
  conversationId: string | null;
  orderId: string | null;
  customer: { displayName: string | null } | null;
};

export const PAGE_SIZE = 20;

export const SENDER_LABELS: Record<string, string> = {
  CUSTOMER: "ลูกค้า",
  AI: "AI",
  STAFF: "พนักงาน",
};
export const DELIVERY_LABELS: Record<string, string> = {
  ACCEPTED: "ส่งถึง LINE แล้ว",
  FAILED: "ส่งไม่สำเร็จ",
  PENDING: "กำลังส่ง",
  RECEIVED: "รับแล้ว",
};
export const CASE_STATUS_LABELS: Record<string, string> = {
  OPEN: "เปิดอยู่",
  RESOLVED: "แก้ไขแล้ว",
};
export const RUN_STATUS_LABELS: Record<string, string> = {
  RUNNING: "กำลังทำงาน",
  COMPLETED: "เสร็จสิ้น",
  FAILED: "ล้มเหลว",
  SKIPPED: "ข้าม",
};
export const OUTCOME_LABELS: Record<string, string> = {
  REPLIED: "ตอบแล้ว",
  ESCALATED: "ส่งต่อพนักงาน",
  NO_REPLY: "ไม่ตอบ",
  SKIPPED: "ข้าม",
  FAILED: "ล้มเหลว",
};
export const CATEGORY_LABELS: Record<string, string> = {
  PAYMENT: "การชำระเงิน",
  SHIPPING: "การจัดส่ง",
  REFUND: "คืนเงิน/คืนสินค้า",
  COMPLAINT: "ร้องเรียน",
  OTHER: "อื่น ๆ",
};
export const lbl = (map: Record<string, string>, key: string | null | undefined) =>
  key ? (map[key] ?? key) : "-";

export const isMockModel = (model: string | null | undefined) => !!model && model.startsWith("mock/");

/** Usage charge (satang, "credits") as a baht-style string. */
export function creditText(minor: number | string | null | undefined): string {
  const n = Number(minor ?? 0);
  return Number.isFinite(n) ? satangToBaht(Math.trunc(n)) : "-";
}

export type IResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

export function inboxError(status: number, context?: "message"): string {
  if (status === 409 && context === "message")
    return "ส่งข้อความไม่ได้ เพราะยังไม่ได้เชื่อมต่อ LINE OA หรือลูกค้าไม่มีบัญชี LINE ที่ตอบกลับได้";
  if (status === 409) return "รายการนี้ถูกเปลี่ยนแล้ว กรุณารีเฟรชแล้วลองใหม่";
  if (status === 400 || status === 422) return "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่";
  if (status === 401) return "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่";
  if (status === 403) return "ไม่มีสิทธิ์ทำรายการนี้";
  if (status === 404) return "ไม่พบรายการ";
  if (status === 429) return "ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่";
  if (status === 0) return "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่";
  return "เกิดข้อผิดพลาด กรุณาลองใหม่";
}

/** Client request to the same-origin /api proxy with CSRF header. */
export async function iRequest<T>(
  method: "POST" | "PUT",
  path: string,
  csrfToken: string,
  body: unknown,
  context?: "message",
): Promise<IResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data: data as T };
    return { ok: false, status: res.status, message: inboxError(res.status, context) };
  } catch {
    return { ok: false, status: 0, message: inboxError(0) };
  }
}
