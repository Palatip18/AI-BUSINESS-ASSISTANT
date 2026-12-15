import { satangToBaht } from "./format";

export type PerfCounts = {
  operations: number;
  attempts?: number;
  success: number;
  terminalFailure: number;
  pending?: number;
  policyBlocked?: number;
  handoff?: number;
  unknown?: number;
  successRate: number | null;
};
export type PerfByType = PerfCounts & {
  service: string;
  operationType: string;
  meanMs: number | null;
  p95Ms: number | null;
};
export type Performance = {
  window?: { from: string; to: string };
  byType: PerfByType[];
  totals: PerfCounts;
  reasons: {
    service: string;
    operationType: string;
    outcome: string;
    reasonCode: string;
    operations: number;
  }[];
  daily: { day: string; success: number; terminalFailure: number; other: number }[];
};

export type StoreDashboard = {
  window: { from: string; to: string };
  sales: {
    confirmedPayments: number;
    paidMinor: number;
    shippingMinor: number;
    merchandiseMinor: number;
  };
  unpaidMinor: number;
  orders: Record<string, { orders: number; totalMinor: number }>;
  inventory: {
    activeVariants: number;
    unsold: number;
    reserved: number;
    outOfStockVariants: number;
  };
  work: {
    openCases: number;
    paymentsToReview: number;
    conversationsInTakeover: number;
    readyToShip: number;
    waitingAddress: number;
  };
  activity: {
    activeConversations: number;
    inboundMessages: number;
    aiMessages: number;
    aiRuns: number;
    aiRunOutcomes: Record<string, number>;
    toolOutcomes: { tool: string; outcome: string; calls: number }[];
    ragOutcomes: { FOUND?: number; NO_MATCH?: number };
  };
  connection: { aiEnabled: boolean; line: string };
  performance: Performance;
  credits?: {
    label: string;
    balanceMinor: number;
    heldMinor: number;
    availableMinor: number;
    usageByCategory: { category: string; units: number; chargeMinor: number }[];
  };
};

export type PlatformHealth = {
  service: string;
  status: "OPERATIONAL" | "DEGRADED" | "DOWN" | "UNKNOWN" | string;
  reason: string;
  lastObservedAt: string | null;
  lastStatus?: string;
  latencyMs: number | null;
  source?: string;
};
export type PlatformDashboard = {
  window: { from: string; to: string };
  stores: { total: number; active: number };
  operations: Performance;
  perStore: {
    merchantId: string;
    store: string;
    operations: number;
    success: number;
    terminalFailure: number;
    successRate: number | null;
  }[];
  health: PlatformHealth[];
  costs?: {
    note: string;
    groups: {
      category: string;
      currency: string | null;
      valueStatus: "ACTUAL" | "ESTIMATED" | "UNKNOWN" | string;
      evidenceMode: "LIVE" | "TEST" | string;
      observations: number;
      amountMinor: number | null;
    }[];
  };
};

export const NO_DATA = "ไม่มีข้อมูล";
export const UNKNOWN_COST = "ไม่ทราบ (ไม่มีหลักฐาน)";

/** successRate is a 0..1 fraction (values above 1 are treated as percent); null means no data. */
export function rateText(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return NO_DATA;
  const pct = rate <= 1 ? rate * 100 : rate;
  return `${(Math.round(pct * 10) / 10).toLocaleString("th-TH")}%`;
}
export function msText(ms: number | null | undefined): string {
  return ms === null || ms === undefined ? NO_DATA : `${Math.round(ms).toLocaleString("th-TH")} ms`;
}
export function moneyText(minor: number): string {
  return minor < 0 ? `-${satangToBaht(-minor)}` : satangToBaht(minor);
}
/** Cost amount: UNKNOWN or missing amount is never shown as zero. */
export function costText(g: {
  valueStatus: string;
  amountMinor: number | null;
  currency: string | null;
}): string {
  if (g.valueStatus === "UNKNOWN" || g.amountMinor === null || g.amountMinor === undefined)
    return UNKNOWN_COST;
  const n = g.amountMinor;
  const amount = (n < 0 ? "-" : "") + satangToBaht(Math.abs(n));
  return g.currency ? `${amount} ${g.currency}` : amount;
}

const DAY = 86_400_000;
const TZ = "+07:00";

/** Date inputs (YYYY-MM-DD, Bangkok days) to an API window. Default is the last 7 days. */
export function windowFromParams(
  sp: { from?: string; to?: string },
  now = new Date(),
): { query: string; from: string; to: string } {
  const ok = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  let to = now;
  let from = new Date(now.getTime() - 7 * DAY);
  if (ok(sp.to)) {
    const end = new Date(Date.parse(`${sp.to}T00:00:00${TZ}`) + DAY);
    to = end.getTime() > now.getTime() ? now : end;
  }
  if (ok(sp.from)) from = new Date(`${sp.from}T00:00:00${TZ}`);
  else if (ok(sp.to)) from = new Date(to.getTime() - 7 * DAY);
  const q = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
  return {
    query: q.toString(),
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

export function dashboardError(status: number): string {
  if (status === 400) return "ช่วงวันที่ไม่ถูกต้อง (ต้องไม่เกิน 92 วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด)";
  if (status === 403) return "ไม่มีสิทธิ์ดูข้อมูลนี้";
  return "โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่";
}

export const HEALTH_LABELS: Record<string, string> = {
  OPERATIONAL: "ปกติ",
  DEGRADED: "ช้า/ผิดปกติบางส่วน",
  DOWN: "ใช้งานไม่ได้",
  UNKNOWN: "ไม่ทราบสถานะ",
};
export const VALUE_STATUS_LABELS: Record<string, string> = {
  ACTUAL: "ค่าจริง",
  ESTIMATED: "ค่าประมาณ",
  UNKNOWN: "ไม่ทราบ",
};

export const NARRATIVE_LABELS: Record<string, string> = {
  GENERATED: "สร้างข้อความสรุปแล้ว",
  SKIPPED_AI_DISABLED: "ข้าม: AI ปิดอยู่",
  SKIPPED_NO_CREDITS: "ข้าม: เครดิตไม่พอ",
  SKIPPED_NOT_REQUESTED: "ข้าม: ไม่ได้ขอข้อความสรุป",
  REJECTED_VALIDATION: "ไม่ผ่านการตรวจสอบ จึงไม่แสดง",
  FAILED: "สร้างข้อความสรุปไม่สำเร็จ",
  PENDING: "กำลังสร้าง",
};
export const REPORT_STATUS_LABELS: Record<string, string> = {
  READY: "พร้อม",
  GENERATING: "กำลังสร้าง",
  FAILED: "ล้มเหลว",
};
export const DELIVERY_STATE_LABELS: Record<string, string> = {
  PENDING: "รอส่ง",
  SENT: "ส่งแล้ว",
  FAILED: "ส่งไม่สำเร็จ",
  SKIPPED: "ข้าม",
};

export type ReportListItem = {
  id: string;
  businessDate: string;
  slotKey: string;
  cutoffAt: string;
  status: string;
  narrativeStatus: string;
  createdAt: string;
};
export type ReportDetail = ReportListItem & {
  timezoneSnapshot: string;
  windowStartAt: string;
  metrics: Record<string, string | number>;
  fulfillmentSnapshot: {
    readyToShip?: unknown[];
    picking?: unknown[];
    unpaid?: unknown[];
    missingAddress?: unknown[];
    exceptions?: unknown[];
  };
  narrative: string | null;
  deliveries: {
    state: string;
    attemptCount: number;
    lastErrorCode: string | null;
    sentAt: string | null;
    recipient: { displayLabel: string | null } | null;
  }[];
};
export type ReportSchedule = {
  schedule: {
    enabled: boolean;
    deliveryEnabled: boolean;
    localTime: string;
    timezone: string;
    maxSendsPerRun: number;
  } | null;
  recipients: {
    id: string;
    displayLabel: string | null;
    status: string;
    verifiedAt: string | null;
    memberId: string;
    lineUserId: string;
  }[];
};
