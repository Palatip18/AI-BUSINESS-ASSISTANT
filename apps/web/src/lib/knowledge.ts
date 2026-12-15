export type KnowledgeKind =
  | "POLICY" | "FAQ" | "PRODUCT_INFO" | "SHIPPING" | "PAYMENT" | "OTHER" | "DOCUMENT";

export type KnowledgeItem = {
  id: string;
  version: number;
  kind: KnowledgeKind;
  title: string;
  status: string;
  indexStatus: string;
  isCurrent: boolean;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  approvedAt: string | null;
  archivedAt: string | null;
  publishedIndexGeneration: number | null;
  documentId: string | null;
};
export type Embedding = { mode: "MOCK" | "LIVE"; provider: string; model: string; dimensions: number };
export type KnowledgeList = {
  embedding: Embedding;
  families: { familyId: string; current: KnowledgeItem | null; draft: KnowledgeItem | null }[];
};
export type KnowledgeDetail = {
  item: KnowledgeItem & {
    body: string;
    document: { filename: string; mimeType: string; version: number } | null;
  };
  versions: {
    id: string; version: number; status: string; indexStatus: string;
    isCurrent: boolean; approvedAt: string | null; archivedAt: string | null;
  }[];
  publishedChunks: number;
  embedding: Embedding;
};
export type IndexResult = { indexStatus: string; reason?: string; generation?: number; chunks?: number; mode?: string };
export type SearchResult = {
  outcome: "FOUND" | "NO_MATCH";
  mode: string;
  chunks: { chunkId: string; itemId: string; familyId: string; version: number; title: string; content: string; similarity: number }[];
};

export const KIND_LABELS: Record<KnowledgeKind, string> = {
  POLICY: "นโยบาย",
  FAQ: "คำถามที่พบบ่อย",
  PRODUCT_INFO: "ข้อมูลสินค้า",
  SHIPPING: "การจัดส่ง",
  PAYMENT: "การชำระเงิน",
  OTHER: "อื่น ๆ",
  DOCUMENT: "เอกสาร",
};
export const STATUS_LABELS: Record<string, string> = {
  DRAFT: "ฉบับร่าง",
  APPROVED: "อนุมัติแล้ว",
  ARCHIVED: "เก็บถาวร",
  SUPERSEDED: "ถูกแทนที่",
};
export const INDEX_LABELS: Record<string, string> = {
  PENDING: "รอทำดัชนี",
  NOT_INDEXED: "ยังไม่ทำดัชนี",
  INDEXED: "ทำดัชนีแล้ว",
  FAILED: "ทำดัชนีไม่สำเร็จ",
  SUPERSEDED: "ถูกแทนที่",
};
export const WARNING_LABELS: Record<string, string> = {
  PDF_TEXT_ORDER_MAY_BE_IMPERFECT: "ลำดับข้อความจาก PDF อาจไม่ถูกต้อง",
};
const UPLOAD_ERRORS: Record<string, string> = {
  UNSUPPORTED_TYPE: "ไม่รองรับชนิดไฟล์นี้ (รองรับ PDF, DOCX, TXT)",
  TOO_LARGE: "ไฟล์ใหญ่เกิน 10 MB",
  ENCRYPTED: "ไฟล์ถูกเข้ารหัสหรือมีรหัสผ่าน",
  CORRUPT: "ไฟล์เสียหายหรืออ่านไม่ได้",
  NO_TEXT: "ไม่พบข้อความในไฟล์",
  TOO_MANY_PAGES: "จำนวนหน้าเกินที่รองรับ",
  TIMEOUT: "ประมวลผลไฟล์นานเกินไป กรุณาลองใหม่",
};

export function label(map: Record<string, string>, key: string): string {
  return map[key] ?? key;
}
export function indexFailureText(reason?: string): string {
  if (reason && /credit|402|INSUFFICIENT/i.test(reason)) return "เครดิตไม่เพียงพอสำหรับทำดัชนี";
  if (reason && /rate/i.test(reason)) return "ยังไม่มีอัตราค่าบริการ embedding หรือเครดิตไม่เพียงพอ";
  return "ทำดัชนีไม่สำเร็จ กรุณาลองใหม่ภายหลัง";
}

export type KResult<T> =
  { ok: true; data: T } | { ok: false; status: number; message: string };

export function errorText(status: number, code: string | undefined, fallback: string): string {
  if (code && UPLOAD_ERRORS[code]) return UPLOAD_ERRORS[code];
  if (status === 402) return "เครดิตไม่เพียงพอ กรุณาเติมเครดิตแล้วลองใหม่";
  if (status === 409) return "ยังไม่มีอัตราค่าบริการ embedding หรือรายการนี้ถูกเปลี่ยนแล้ว กรุณาลองใหม่ภายหลัง";
  if (status === 403) return "ไม่มีสิทธิ์ทำรายการนี้";
  if (status === 404) return "ไม่พบรายการ";
  if (status === 413) return UPLOAD_ERRORS.TOO_LARGE as string;
  if (status === 429) return "ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่";
  if (status === 0) return fallback;
  return "เกิดข้อผิดพลาด กรุณาลองใหม่";
}

/** Client-side request to the same-origin /api proxy (JSON or multipart). */
export async function kRequest<T>(
  path: string,
  csrfToken: string,
  body?: unknown,
  form?: FormData,
): Promise<KResult<T>> {
  const headers: Record<string, string> = { "x-csrf-token": csrfToken };
  if (!form) headers["Content-Type"] = "application/json";
  try {
    const res = await fetch(`/api${path}`, {
      method: "POST",
      headers,
      body: form ?? JSON.stringify(body ?? {}),
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data: data as T };
    const code = data && typeof data.code === "string" ? data.code : undefined;
    return { ok: false, status: res.status, message: errorText(res.status, code, "") };
  } catch {
    return { ok: false, status: 0, message: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่" };
  }
}

export function toIsoOrNull(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
