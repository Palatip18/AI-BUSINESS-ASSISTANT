import { bahtToSatang } from "./format";

export type Stock = { unsold: number; reserved: number; available: number; sold?: number };
export type Variant = {
  id: string;
  sku: string;
  label: string;
  options: Record<string, string>;
  priceMinor: number;
  isDefault: boolean;
  status: "ACTIVE" | "ARCHIVED";
  stock: Stock;
};
export type Product = {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  salesUnit: string;
  status: "ACTIVE" | "ARCHIVED";
  archivedAt: string | null;
  variants: Variant[];
};
export type Movement = {
  id: string;
  kind: string;
  unsoldDelta: number;
  reservedDelta: number;
  orderItemId: string | null;
  actorMemberId: string | null;
  createdAt: string;
};

export const MOVEMENT_LABELS: Record<string, string> = {
  RECEIPT: "รับเข้า",
  ADJUSTMENT: "ปรับยอด",
  RESERVE: "จอง",
  RELEASE: "คืนยอดจอง",
  SALE: "ขาย",
};

/** "สี=แดง, ไซซ์=M" -> {สี:"แดง", ไซซ์:"M"}. Returns null when a pair is malformed or a name repeats. */
export function parseOptions(input: string): Record<string, string> | null {
  const result: Record<string, string> = {};
  for (const part of input.split(/[,\n]/)) {
    if (part.trim() === "") continue;
    const i = part.indexOf("=");
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (i < 0 || !name || !value || name in result) return null;
    result[name] = value;
  }
  return result;
}

export function formatOptions(options: Record<string, string>): string {
  return Object.entries(options)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

export type VariantRow = {
  sku: string;
  label: string;
  options: string;
  price: string;
  stock: string;
};

export type VariantPayload = {
  sku: string;
  label: string;
  options: Record<string, string>;
  priceMinor: number;
  initialStock: number;
};

/** Validate form rows into API variants; returns a Thai error message on the first problem. */
export function buildVariants(
  rows: VariantRow[],
): { ok: true; variants: VariantPayload[] } | { ok: false; error: string } {
  const variants: VariantPayload[] = [];
  const skus = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const n = i + 1;
    const sku = r.sku.trim();
    if (!sku) return { ok: false, error: `ตัวเลือกที่ ${n}: กรุณากรอก SKU` };
    if (skus.has(sku)) return { ok: false, error: `ตัวเลือกที่ ${n}: SKU ซ้ำกัน` };
    skus.add(sku);
    const options = parseOptions(r.options);
    if (!options) {
      return { ok: false, error: `ตัวเลือกที่ ${n}: รูปแบบตัวเลือกต้องเป็น ชื่อ=ค่า เช่น สี=แดง` };
    }
    const priceMinor = bahtToSatang(r.price);
    if (priceMinor === null) return { ok: false, error: `ตัวเลือกที่ ${n}: ราคาไม่ถูกต้อง` };
    const stockText = r.stock.trim() === "" ? "0" : r.stock.trim();
    if (!/^\d{1,9}$/.test(stockText)) {
      return { ok: false, error: `ตัวเลือกที่ ${n}: จำนวนสต็อกต้องเป็นจำนวนเต็มไม่ติดลบ` };
    }
    variants.push({
      sku,
      label: r.label.trim() || sku,
      options,
      priceMinor,
      initialStock: Number(stockText),
    });
  }
  return { ok: true, variants };
}
