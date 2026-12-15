// Demo dataset importer (R2D2 "ABA Demo Data 1.0.0") for the SEPARATE local database `aba_demo`.
// Run from apps/api:  pnpm exec tsx prisma/demo-import/import-demo.ts [--dry-run] [--with-evidence=<dir>]
// See README.md. Never prints secrets: the DB URL is derived in memory, passwords are read from the local
// DEMO-ACCOUNTS.md, hashed with the app's own Argon2id hashPassword, and never logged or stored in clear.
//
// Safety: refuses any database whose name is not exactly `aba_demo`; never truncates/deletes/updates existing
// rows; append-only tables are insert-only; rows that already exist (by id) are skipped, so a second run
// changes nothing. Schema, migrations and application source are untouched: where the dataset's vocabulary
// differs from the schema's CHECKs, the importer adapts the VALUE and records every adaptation.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import pg from "pg";
import { hashPassword } from "../../src/auth/password.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../../..");
config({ path: join(repoRoot, ".env"), quiet: true });

const DATASET = resolve(process.env.DEMO_DATASET_DIR ?? join(repoRoot, ".internal", "demo-data-1.0.0"));
const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const evidenceArg = args.find((a) => a.startsWith("--with-evidence="));
const EVIDENCE_DIR = evidenceArg ? resolve(evidenceArg.split("=")[1] ?? "") : null;
const REPORT_JSON = args.find((a) => a.startsWith("--json-out="))?.split("=")[1];

type Row = Record<string, unknown>;
function rowsFrom(value: unknown, source: string): Row[] {
  if (!Array.isArray(value)) throw new Error(`${source}: expected an array of rows`);
  return value.map((row: unknown) => {
    if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error(`${source}: expected object rows`);
    return row as Row;
  });
}
const readJson = (rel: string): Row[] => rowsFrom(JSON.parse(readFileSync(join(DATASET, rel), "utf8")) as unknown, rel);
function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`expected string field ${key}`);
  return value;
}
function number(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`expected finite numeric field ${key}`);
  return value;
}
function display(value: unknown): string {
  if (value !== null && value !== undefined && !["string", "number", "boolean"].includes(typeof value)) {
    throw new Error("expected scalar diagnostic value");
  }
  return String(value);
}
function optionalText(row: Row, key: string): string | null {
  return row[key] == null ? null : text(row, key);
}

// ---------------------------------------------------------------------------------------------------------
// Entity -> table (29 entities with rows in the dataset)
// ---------------------------------------------------------------------------------------------------------
const TABLE: Record<string, string> = {
  UserAccount: "user_accounts",
  PlatformRole: "platform_roles",
  ServiceRate: "service_rates",
  PlatformCostObservation: "platform_cost_observations",
  Merchant: "merchants",
  MerchantMember: "merchant_members",
  MerchantSettings: "merchant_settings",
  Product: "products",
  ProductVariant: "product_variants",
  Inventory: "inventories",
  Customer: "customers",
  Order: "orders",
  OrderItem: "order_items",
  OrderConfirmation: "order_confirmations",
  StockReservation: "stock_reservations",
  EvidenceFile: "evidence_files",
  Payment: "payments",
  PaymentVerification: "payment_verifications",
  ShippingRecord: "shipping_records",
  StockMovement: "stock_movements",
  OrderEvent: "order_events",
  CreditWallet: "credit_wallets",
  CreditTopUp: "credit_top_ups",
  CreditHold: "credit_holds",
  UsageRecord: "usage_records",
  UsageChargeLine: "usage_charge_lines",
  CreditLedger: "credit_ledger_entries",
  KnowledgeItem: "knowledge_items",
  OperationalAttempt: "operational_attempts",
};
// Order inside one store transaction (FKs, triggers: items while DRAFT, reservation needs confirmation, ...).
const TENANT_ORDER = [
  "MerchantSettings", "Product", "ProductVariant", "Inventory", "Customer", "Order", "OrderItem",
  "OrderConfirmation", "StockReservation", "EvidenceFile", "Payment", "PaymentVerification", "ShippingRecord",
  "StockMovement", "OrderEvent", "CreditWallet", "CreditTopUp", "CreditHold", "UsageRecord", "UsageChargeLine",
  "CreditLedger", "KnowledgeItem", "OperationalAttempt",
];

// ---------------------------------------------------------------------------------------------------------
// Load + adapt
// ---------------------------------------------------------------------------------------------------------
const raw: Record<string, Row[]> = {};
for (const e of Object.keys(TABLE)) raw[e] = readJson(`demo/rows/${e}.json`);

const adaptLog = new Map<string, number>(); // "Entity.field: from -> to" -> rows
const held: string[] = [];
const note = (entity: string, field: string, from: unknown, to: unknown, n = 1) => {
  const k = `${entity}.${field}: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`;
  adaptLog.set(k, (adaptLog.get(k) ?? 0) + n);
};
function mapped(entity: string, field: string, table: Record<string, string>, v: string): string {
  const t = table[v];
  if (t === undefined) throw new Error(`${entity}.${field}: no mapping for value ${JSON.stringify(v)}`);
  if (t !== v) note(entity, field, v, t);
  return t;
}
const slugOf = new Map<string, string>(raw.Merchant!.map((m) => [text(m, "id"), text(m, "slug")]));
const hex = (h: string | null) => (h == null ? null : `\\x${h}`);

const RATE_CATEGORY = {
  INPUT_TOKENS: "LLM_INPUT_TOKENS", OUTPUT_TOKENS: "LLM_OUTPUT_TOKENS", EMBEDDINGS: "EMBEDDING_TOKENS",
  IMAGE_PROCESSING: "IMAGE_PROCESSING", SLIP_VERIFICATION: "SLIP_CHECK",
};
const evidenceHeld = !EVIDENCE_DIR;
const M: Record<string, Row[]> = {}; // adapted rows (DB column names), ready for insert
const evMap: Map<string, { file: string; object_key: string }> = new Map(
  readJson("demo/evidence-map.json").map((r) => [text(r, "evidence_id"), { file: text(r, "file"), object_key: text(r, "object_key") }]),
);
const newEvidenceKey = (r: Row) => `${text(r, "merchant_id")}/evidence/${text(r, "id")}`; // matches LocalObjectStorage KEY format

for (const [entity, rows] of Object.entries(raw)) {
  M[entity] = rows.map((r) => {
    const o: Row = { ...r };
    switch (entity) {
      case "ServiceRate":
        o.category = mapped(entity, "category", RATE_CATEGORY, text(r, "category"));
        break;
      case "UsageChargeLine":
        o.category = mapped(entity, "category", RATE_CATEGORY, text(r, "category"));
        break;
      case "StockMovement":
        o.kind = mapped(entity, "kind", { RESTOCK: "RECEIPT", RESERVE: "RESERVE", RELEASE: "RELEASE", SALE: "SALE" }, text(r, "kind"));
        break;
      case "StockReservation":
        o.state = mapped(entity, "state", { HELD: "HELD", RELEASED: "RELEASED", EXPIRED: "EXPIRED", CONSUMED: "SOLD" }, text(r, "state"));
        break;
      case "OrderConfirmation":
        o.summary_hash = hex(optionalText(r, "summary_hash"));
        break;
      case "EvidenceFile":
        o.sha256 = hex(optionalText(r, "sha256"));
        if (!evidenceHeld) o.object_key = newEvidenceKey(r);
        break;
      case "Payment":
        if (evidenceHeld && r.evidence_id) { o.evidence_id = null; note(entity, "evidence_id", "<uuid>", null); }
        break;
      case "PaymentVerification":
        o.source = mapped(entity, "source", { MANUAL: "OWNER_REVIEW" }, text(r, "source"));
        o.outcome = mapped(entity, "outcome", { CONFIRMED: "CONFIRMED", REJECTED: "REJECTED", PENDING: "UNCERTAIN" }, text(r, "outcome"));
        break;
      case "CreditTopUp":
        o.mode = mapped(entity, "mode", { MANUAL_TRANSFER: "SIMULATED_TRANSFER", DEMO_QR: "SIMULATED_QR" }, text(r, "mode"));
        o.state = mapped(entity, "state", { PENDING: "PENDING", APPROVED: "CONFIRMED", REJECTED: "REJECTED", FAILED: "REJECTED" }, text(r, "state"));
        if (r.external_ref) { // external_ref is globally unique in the schema; the dataset repeats it per store
          o.external_ref = `${slugOf.get(text(r, "merchant_id"))}:${display(r.external_ref)}`;
          note(entity, "external_ref", "<ref>", "<store-slug>:<ref>");
        }
        if (evidenceHeld && r.evidence_id) { o.evidence_id = null; note(entity, "evidence_id", "<uuid>", null); }
        break;
      case "UsageRecord":
        o.status = mapped(entity, "status", { SETTLED: "SETTLED", RELEASED: "NO_CHARGE", PENDING_RECONCILIATION: "PENDING_RECONCILIATION" }, text(r, "status"));
        if (r.provider_call_id) { // unique per (provider, model, provider_call_id) globally
          o.provider_call_id = `${slugOf.get(text(r, "merchant_id"))}:${display(r.provider_call_id)}`;
          note(entity, "provider_call_id", "<id>", "<store-slug>:<id>");
        }
        break;
      case "CreditLedger":
        o.kind = mapped(entity, "kind", { TOP_UP: "TOPUP", ADJUSTMENT: "CORRECTION", HOLD: "HOLD", RELEASE: "HOLD_RELEASE", CHARGE: "CHARGE" }, text(r, "kind"));
        break;
      case "OperationalAttempt":
        break;
    }
    return o;
  });
}
// Rows that cannot be imported without inventing values are SKIPPED and listed (id, field, dataset value, schema rule).
const skipped: { entity: string; id: string; field: string; value: unknown; rule: string }[] = [];
{
  const SERVICES = ["FRONTEND", "BACKEND", "POSTGRESQL", "OPENAI", "LINE", "R2", "RAG", "CREDIT_BILLING", "SCHEDULER"];
  const keep: Row[] = [];
  for (const r of M.OperationalAttempt!) {
    const bad: [string, unknown, string][] = [];
    if (!SERVICES.includes(text(r, "service"))) bad.push(["service", text(r, "service"), "operational_attempts_service_valid: service IN (" + SERVICES.join(", ") + ")"]);
    if ((number(r, "attempt_no") === 0) !== (text(r, "outcome") === "POLICY_BLOCKED")) bad.push(["attempt_no", `${number(r, "attempt_no")} with outcome ${text(r, "outcome")}`, "operational_attempts_policy_attempt: (attempt_no = 0) = (outcome = 'POLICY_BLOCKED')"]);
    if (r.reason_code == null && !["SUCCESS", "QUEUED", "RUNNING"].includes(text(r, "outcome"))) bad.push(["reason_code", `null with outcome ${text(r, "outcome")}`, "operational_attempts_reason_required: reason_code required unless outcome IN (SUCCESS, QUEUED, RUNNING)"]);
    if (bad.length) for (const [field, value, rule] of bad) skipped.push({ entity: "OperationalAttempt", id: text(r, "id"), field, value, rule });
    else keep.push(r);
  }
  M.OperationalAttempt = keep;
}
if (evidenceHeld) {
  held.push("EvidenceFile (30 rows): object_key namespace `aba-demo/...` does not match the app's LocalObjectStorage key format; no local storage populated. Payment/CreditTopUp evidence_id set to NULL. Re-run with --with-evidence=<dir> to store files and import rows.");
  M.EvidenceFile = [];
}

// ---------------------------------------------------------------------------------------------------------
// Static compatibility validation (CHECKs, uniques, FKs, cross-row triggers) against the migrations' rules
// ---------------------------------------------------------------------------------------------------------
const viol = new Map<string, { n: number; ex: string[] }>();
const chk = (rule: string, ok: boolean, ex: () => string) => {
  if (ok) return;
  const v = viol.get(rule) ?? { n: 0, ex: [] };
  v.n++;
  if (v.ex.length < 3) v.ex.push(ex());
  viol.set(rule, v);
};
const index: Record<string, Map<string, Row>> = {};
for (const e of Object.keys(M)) index[e] = new Map(M[e]!.map((r) => [text(r, "id"), r]));
const uniq = (rule: string, rows: Row[], key: (r: Row) => string | null) => {
  const seen = new Set<string>();
  for (const r of rows) {
    const k = key(r);
    if (k == null) continue;
    chk(`UNIQUE ${rule}`, !seen.has(k), () => `${k} (id ${text(r, "id")})`);
    seen.add(k);
  }
};
const fk = (rule: string, rows: Row[], col: string, parent: string, sameMerchant = true) => {
  for (const r of rows) {
    if (r[col] == null) continue;
    const p = index[parent]?.get(text(r, col));
    chk(`FK ${rule}`, !!p, () => `${col}=${display(r[col])} missing in ${parent}`);
    if (p && sameMerchant && text(r, "merchant_id") !== undefined && text(p, "merchant_id") !== undefined)
      chk(`FK-TENANT ${rule}`, text(p, "merchant_id") === text(r, "merchant_id"), () => `${col}=${display(r[col])} belongs to another store`);
  }
};
const ORDER_STATES = ["DRAFT", "WAITING_VARIANT", "RESERVED_WAITING_PAYMENT", "PAID_WAITING_ADDRESS", "READY_TO_SHIP", "SHIPPED", "COMPLETED", "CANCELLED", "EXPIRED"];
const CONFIRMED_STATES = ["RESERVED_WAITING_PAYMENT", "PAID_WAITING_ADDRESS", "READY_TO_SHIP", "SHIPPED", "COMPLETED"];
const hex64 = /^[0-9a-f]{64}$/;

function validate() {
  const m = (e: string) => M[e]!;
  // identity
  uniq("user_accounts.email", m("UserAccount"), (r) => text(r, "email").toLowerCase());
  for (const r of m("UserAccount")) chk("CHECK user_accounts_session_version_positive", number(r, "session_version") > 0, () => text(r, "id"));
  fk("platform_roles.user_id", m("PlatformRole"), "user_id", "UserAccount", false);
  for (const r of m("PlatformRole")) chk("CHECK platform_roles_role_valid", ["PLATFORM_OWNER", "PLATFORM_STAFF"].includes(text(r, "role")), () => text(r, "role"));
  uniq("platform_roles active user", m("PlatformRole").filter((r) => !r.revoked_at), (r) => text(r, "user_id"));
  uniq("platform_roles single active PLATFORM_OWNER", m("PlatformRole").filter((r) => !r.revoked_at && text(r, "role") === "PLATFORM_OWNER"), () => "owner");
  uniq("merchants.slug", m("Merchant"), (r) => text(r, "slug"));
  uniq("merchants.owner_id", m("Merchant"), (r) => text(r, "owner_id"));
  fk("merchants.owner_id", m("Merchant"), "owner_id", "UserAccount", false);
  fk("merchant_members.merchant_id", m("MerchantMember"), "merchant_id", "Merchant", false);
  fk("merchant_members.user_id", m("MerchantMember"), "user_id", "UserAccount", false);
  for (const r of m("MerchantMember")) chk("CHECK merchant_members_role_valid", ["OWNER", "STAFF"].includes(text(r, "role")), () => text(r, "role"));
  uniq("merchant_members active user", m("MerchantMember").filter((r) => !r.revoked_at), (r) => text(r, "user_id"));
  uniq("merchant_members one active OWNER per store", m("MerchantMember").filter((r) => !r.revoked_at && text(r, "role") === "OWNER"), (r) => text(r, "merchant_id"));
  for (const mer of m("Merchant"))
    chk("TRIGGER merchants_owner_membership (active OWNER member for owner_id)",
      m("MerchantMember").some((x) => text(x, "merchant_id") === text(mer, "id") && text(x, "user_id") === text(mer, "owner_id") && text(x, "role") === "OWNER" && !x.revoked_at), () => text(mer, "id"));
  const platformUsers = new Set(m("PlatformRole").map((r) => text(r, "user_id")));
  for (const r of m("MerchantMember")) chk("TRIGGER role scopes disjoint (platform vs store)", !platformUsers.has(text(r, "user_id")), () => text(r, "user_id"));
  for (const r of m("MerchantSettings")) {
    chk("CHECK merchant_settings_hold_minutes_range", number(r, "hold_minutes") >= 5 && number(r, "hold_minutes") <= 120, () => text(r, "id"));
    chk("CHECK merchant_settings_free_shipping_requires_fee", r.free_shipping_min_subtotal_minor == null || (r.shipping_fee_minor != null && number(r, "free_shipping_min_subtotal_minor") >= 0), () => text(r, "id"));
  }
  uniq("merchant_settings.merchant_id", m("MerchantSettings"), (r) => text(r, "merchant_id"));
  // catalog
  for (const e of ["MerchantSettings", "Product", "ProductVariant", "Inventory", "Customer", "Order", "OrderItem", "OrderConfirmation", "StockReservation", "Payment", "PaymentVerification", "ShippingRecord", "StockMovement", "OrderEvent", "CreditWallet", "CreditTopUp", "CreditHold", "UsageRecord", "UsageChargeLine", "CreditLedger", "KnowledgeItem", "OperationalAttempt", "EvidenceFile"])
    fk(`${TABLE[e]}.merchant_id`, m(e), "merchant_id", "Merchant", false);
  for (const r of m("Product")) chk("CHECK products_sales_unit_nonblank", text(r, "sales_unit").trim().length > 0, () => text(r, "id"));
  fk("product_variants.product_id", m("ProductVariant"), "product_id", "Product");
  uniq("product_variants (merchant, sku)", m("ProductVariant"), (r) => `${text(r, "merchant_id")}/${text(r, "sku")}`);
  uniq("product_variants one default per product", m("ProductVariant").filter((r) => r.is_default), (r) => text(r, "product_id"));
  for (const r of m("ProductVariant")) chk("CHECK product_variants_price_nonnegative", number(r, "price_minor") >= 0 && text(r, "sku").trim().length > 0, () => text(r, "id"));
  fk("inventories.variant_id", m("Inventory"), "variant_id", "ProductVariant");
  uniq("inventories (merchant, variant)", m("Inventory"), (r) => `${text(r, "merchant_id")}/${text(r, "variant_id")}`);
  for (const r of m("Inventory")) chk("CHECK inventories_reserved_within_unsold", number(r, "reserved_qty") >= 0 && number(r, "reserved_qty") <= number(r, "unsold_qty"), () => text(r, "id"));
  // customers / orders
  fk("orders.customer_id", m("Order"), "customer_id", "Customer");
  fk("orders.created_by_member_id", m("Order"), "created_by_member_id", "MerchantMember");
  uniq("orders (merchant, number)", m("Order"), (r) => `${text(r, "merchant_id")}/${text(r, "number")}`);
  for (const r of m("Order")) {
    chk("CHECK orders_state_valid", ORDER_STATES.includes(text(r, "state")), () => `${text(r, "id")} ${text(r, "state")}`);
    chk("CHECK orders_shipping_required_after_confirmation", r.shipping_minor != null || !CONFIRMED_STATES.includes(text(r, "state")), () => `${text(r, "id")} ${text(r, "state")}`);
    chk("CHECK orders_total/shipping nonnegative", number(r, "total_minor") >= 0 && (r.shipping_minor == null || number(r, "shipping_minor") >= 0), () => text(r, "id"));
  }
  fk("order_items.order_id", m("OrderItem"), "order_id", "Order");
  fk("order_items.variant_id", m("OrderItem"), "variant_id", "ProductVariant");
  for (const r of m("OrderItem")) {
    chk("CHECK order_items_qty/price", number(r, "qty") > 0 && number(r, "unit_price_minor") >= 0 && text(r, "sales_unit_snapshot").trim().length > 0, () => text(r, "id"));
    const v = index.ProductVariant!.get(text(r, "variant_id"));
    chk("snapshot sku matches variant sku", !v || text(v, "sku") === text(r, "sku_snapshot"), () => text(r, "id"));
  }
  const itemsByOrder = new Map<string, Row[]>();
  for (const r of m("OrderItem")) (itemsByOrder.get(text(r, "order_id")) ?? itemsByOrder.set(text(r, "order_id"), []).get(text(r, "order_id"))!).push(r);
  for (const o of m("Order")) {
    const items = itemsByOrder.get(text(o, "id")) ?? [];
    const sub = items.reduce((s, i) => s + number(i, "unit_price_minor") * number(i, "qty"), 0);
    chk("INFO order total = items + shipping", number(o, "total_minor") === sub + Number(o.shipping_minor ?? 0), () => `${text(o, "id")} ${text(o, "state")} total=${number(o, "total_minor")} items=${sub} ship=${display(o.shipping_minor)}`);
  }
  // confirmations / reservations
  fk("order_confirmations.order_id", m("OrderConfirmation"), "order_id", "Order");
  fk("order_confirmations.actor_member_id", m("OrderConfirmation"), "actor_member_id", "MerchantMember");
  uniq("order_confirmations (merchant, order, version)", m("OrderConfirmation"), (r) => `${text(r, "merchant_id")}/${text(r, "order_id")}/${number(r, "order_version")}`);
  uniq("order_confirmations (merchant, idempotency_key)", m("OrderConfirmation"), (r) => `${text(r, "merchant_id")}/${text(r, "idempotency_key")}`);
  for (const r of m("OrderConfirmation")) {
    chk("CHECK order_confirmations_exactly_one_actor", (r.webhook_event_id == null) !== (r.actor_member_id == null), () => text(r, "id"));
    chk("summary_hash is 32-byte hex", typeof r.summary_hash === "string" && hex64.test(r.summary_hash.slice(2)), () => text(r, "id"));
  }
  fk("stock_reservations.order_item_id", m("StockReservation"), "order_item_id", "OrderItem");
  fk("stock_reservations.inventory_id", m("StockReservation"), "inventory_id", "Inventory");
  fk("stock_reservations.confirmation_id", m("StockReservation"), "confirmation_id", "OrderConfirmation");
  uniq("stock_reservations (merchant, confirmation, item)", m("StockReservation"), (r) => `${text(r, "merchant_id")}/${text(r, "confirmation_id")}/${text(r, "order_item_id")}`);
  uniq("stock_reservations one HELD per item", m("StockReservation").filter((r) => text(r, "state") === "HELD"), (r) => text(r, "order_item_id"));
  const invByVariant = new Map(m("Inventory").map((r) => [`${text(r, "merchant_id")}/${text(r, "variant_id")}`, r]));
  const confByOrder = new Map(m("OrderConfirmation").map((r) => [`${text(r, "merchant_id")}/${text(r, "order_id")}`, r]));
  for (const r of m("StockReservation")) {
    chk("CHECK stock_reservations_state_valid", ["HELD", "RELEASED", "EXPIRED", "SOLD"].includes(text(r, "state")), () => `${text(r, "id")} ${text(r, "state")}`);
    chk("CHECK stock_reservations_resolved (HELD <=> resolved_at IS NULL)", (text(r, "state") === "HELD") === (r.resolved_at == null), () => text(r, "id"));
    chk("CHECK stock_reservations_qty_positive", number(r, "qty") > 0, () => text(r, "id"));
    const it = index.OrderItem!.get(text(r, "order_item_id"));
    const inv = it && invByVariant.get(`${text(r, "merchant_id")}/${text(it, "variant_id")}`);
    const conf = it && confByOrder.get(`${text(r, "merchant_id")}/${text(it, "order_id")}`);
    chk("TRIGGER stock_reservations_consistent", !!it && inv?.id === text(r, "inventory_id") && conf?.id === text(r, "confirmation_id"), () => text(r, "id"));
  }
  // payments / shipping
  fk("payments.order_id", m("Payment"), "order_id", "Order");
  fk("payments.reviewer_member_id", m("Payment"), "reviewer_member_id", "MerchantMember");
  fk("payments.evidence_id", m("Payment"), "evidence_id", "EvidenceFile");
  uniq("payments one CONFIRMED per order", m("Payment").filter((r) => text(r, "status") === "CONFIRMED"), (r) => text(r, "order_id"));
  uniq("payments (merchant, reference) when CONFIRMED", m("Payment").filter((r) => text(r, "status") === "CONFIRMED"), (r) => `${text(r, "merchant_id")}/${display(r.reference)}`);
  for (const r of m("Payment")) {
    chk("CHECK payments_status_valid", ["PENDING_VERIFICATION", "CONFIRMED", "REJECTED"].includes(text(r, "status")), () => `${text(r, "id")} ${text(r, "status")}`);
    chk("CHECK payments_confirmed_has_evidence", text(r, "status") !== "CONFIRMED" || (r.amount_minor != null && r.reference != null && r.confirmed_at != null), () => text(r, "id"));
    const o = index.Order!.get(text(r, "order_id"));
    chk("INFO confirmed payment amount = order total", text(r, "status") !== "CONFIRMED" || !o || Number(r.amount_minor) === Number(number(o, "total_minor")), () => `${text(r, "id")} ${display(r.amount_minor)} vs ${display(o?.total_minor)}`);
  }
  fk("payment_verifications.payment_id", m("PaymentVerification"), "payment_id", "Payment");
  uniq("payment_verifications (merchant, idempotency_key)", m("PaymentVerification"), (r) => `${text(r, "merchant_id")}/${text(r, "idempotency_key")}`);
  for (const r of m("PaymentVerification")) {
    chk("CHECK payment_verifications_source_valid", ["OWNER_REVIEW", "PROVIDER"].includes(text(r, "source")), () => text(r, "source"));
    chk("CHECK payment_verifications_outcome_valid", ["CONFIRMED", "REJECTED", "UNCERTAIN"].includes(text(r, "outcome")), () => text(r, "outcome"));
  }
  fk("shipping_records.order_id", m("ShippingRecord"), "order_id", "Order");
  fk("shipping_records.updated_by_member_id", m("ShippingRecord"), "updated_by_member_id", "MerchantMember");
  uniq("shipping_records (merchant, order)", m("ShippingRecord"), (r) => `${text(r, "merchant_id")}/${text(r, "order_id")}`);
  for (const r of m("ShippingRecord")) {
    chk("CHECK shipping_records_status_valid", ["PENDING", "SHIPPED", "COMPLETED"].includes(text(r, "status")), () => text(r, "status"));
    chk("CHECK shipping_records_shipped_requires_tracking", r.shipped_at == null || (r.carrier != null && r.tracking_code != null), () => text(r, "id"));
    chk("CHECK shipping_records_completed_after_shipped", r.completed_at == null || r.shipped_at != null, () => text(r, "id"));
  }
  // evidence
  for (const r of m("EvidenceFile")) {
    chk("CHECK evidence_files_size_positive", number(r, "size_bytes") > 0, () => text(r, "id"));
    chk("CHECK evidence_files_sha256_32_bytes", r.sha256 == null || hex64.test(text(r, "sha256").slice(2)), () => text(r, "id"));
  }
  uniq("evidence_files.object_key (global)", m("EvidenceFile"), (r) => optionalText(r, "object_key"));
  // movements / events
  fk("stock_movements.inventory_id", m("StockMovement"), "inventory_id", "Inventory");
  fk("stock_movements.order_item_id", m("StockMovement"), "order_item_id", "OrderItem");
  fk("stock_movements.actor_member_id", m("StockMovement"), "actor_member_id", "MerchantMember");
  uniq("stock_movements (merchant, effect_key)", m("StockMovement"), (r) => `${text(r, "merchant_id")}/${text(r, "effect_key")}`);
  const invById = index.Inventory!;
  const sums = new Map<string, [number, number]>();
  for (const r of m("StockMovement")) {
    const k = text(r, "kind"), u = number(r, "unsold_delta"), d = number(r, "reserved_delta");
    chk("CHECK stock_movements_kind_valid", ["RECEIPT", "ADJUSTMENT", "RESERVE", "RELEASE", "SALE"].includes(k), () => `${text(r, "id")} ${k}`);
    chk("CHECK stock_movements_has_effect", u !== 0 || d !== 0, () => text(r, "id"));
    chk("CHECK stock_movements_kind_effect",
      (k === "RECEIPT" && u > 0 && d === 0) || (k === "ADJUSTMENT" && u !== 0 && d === 0) || (k === "RESERVE" && u === 0 && d > 0) ||
      (k === "RELEASE" && u === 0 && d < 0) || (k === "SALE" && u < 0 && d === u), () => `${text(r, "id")} ${k} ${u}/${d}`);
    chk("CHECK stock_movements_order_line_required", ["RECEIPT", "ADJUSTMENT"].includes(k) || r.order_item_id != null, () => text(r, "id"));
    if (r.order_item_id) {
      const it = index.OrderItem!.get(text(r, "order_item_id"));
      const inv = it && invByVariant.get(`${text(r, "merchant_id")}/${text(it, "variant_id")}`);
      chk("TRIGGER stock_movements_item_variant", inv?.id === text(r, "inventory_id"), () => text(r, "id"));
    }
    const s = sums.get(text(r, "inventory_id")) ?? [0, 0];
    sums.set(text(r, "inventory_id"), [s[0] + u, s[1] + d]);
  }
  for (const [iid, [u, d]] of sums) {
    const inv = invById.get(iid);
    chk("INFO inventory snapshot = sum of movements (unsold)", !inv || number(inv, "unsold_qty") === u, () => `${iid} snapshot ${display(inv?.unsold_qty)} vs movements ${u}`);
    chk("INFO inventory snapshot = sum of movements (reserved)", !inv || number(inv, "reserved_qty") === d, () => `${iid} snapshot ${display(inv?.reserved_qty)} vs movements ${d}`);
  }
  fk("order_events.order_id", m("OrderEvent"), "order_id", "Order");
  fk("order_events.actor_member_id", m("OrderEvent"), "actor_member_id", "MerchantMember");
  uniq("order_events (merchant, idempotency_key)", m("OrderEvent"), (r) => `${text(r, "merchant_id")}/${text(r, "idempotency_key")}`);
  const lastEvent = new Map<string, Row>();
  for (const r of m("OrderEvent")) { const p = lastEvent.get(text(r, "order_id")); if (!p || text(r, "created_at") >= text(p, "created_at")) lastEvent.set(text(r, "order_id"), r); }
  for (const o of m("Order")) chk("INFO last OrderEvent.new_state = Order.state", lastEvent.get(text(o, "id"))?.new_state === text(o, "state"), () => `${text(o, "id")} ${text(o, "state")} vs ${display(lastEvent.get(text(o, "id"))?.new_state)}`);
  // credit
  uniq("credit_wallets.merchant_id", m("CreditWallet"), (r) => text(r, "merchant_id"));
  for (const r of m("CreditWallet")) chk("CHECK credit_wallets_held_within_balance", number(r, "held_minor") >= 0 && number(r, "held_minor") <= number(r, "balance_minor"), () => text(r, "id"));
  fk("credit_top_ups.wallet_id", m("CreditTopUp"), "wallet_id", "CreditWallet");
  fk("credit_top_ups.requested_by_member_id", m("CreditTopUp"), "requested_by_member_id", "MerchantMember");
  fk("credit_top_ups.reviewed_by_role_id", m("CreditTopUp"), "reviewed_by_role_id", "PlatformRole", false);
  fk("credit_top_ups.evidence_id", m("CreditTopUp"), "evidence_id", "EvidenceFile");
  uniq("credit_top_ups (merchant, idempotency_key)", m("CreditTopUp"), (r) => `${text(r, "merchant_id")}/${text(r, "idempotency_key")}`);
  uniq("credit_top_ups.external_ref (global)", m("CreditTopUp"), (r) => optionalText(r, "external_ref"));
  for (const r of m("CreditTopUp")) {
    chk("CHECK credit_top_ups_mode_valid", ["SIMULATED_TRANSFER", "SIMULATED_QR"].includes(text(r, "mode")), () => text(r, "mode"));
    chk("CHECK credit_top_ups_state_valid", ["PENDING", "CONFIRMED", "REJECTED"].includes(text(r, "state")), () => text(r, "state"));
    chk("CHECK credit_top_ups_reviewed (PENDING <=> reviewed_at IS NULL)", (text(r, "state") === "PENDING") === (r.reviewed_at == null), () => `${text(r, "id")} ${text(r, "state")}`);
    chk("CHECK credit_top_ups_amount_positive", number(r, "amount_minor") > 0, () => text(r, "id"));
  }
  fk("credit_holds.wallet_id", m("CreditHold"), "wallet_id", "CreditWallet");
  uniq("credit_holds (merchant, call_key)", m("CreditHold"), (r) => `${text(r, "merchant_id")}/${text(r, "call_key")}`);
  for (const r of m("CreditHold")) {
    chk("CHECK credit_holds_state_valid", ["HELD", "SETTLED", "RELEASED"].includes(text(r, "state")), () => text(r, "state"));
    chk("CHECK credit_holds_settled (HELD <=> settled_at IS NULL)", (text(r, "state") === "HELD") === (r.settled_at == null), () => text(r, "id"));
  }
  fk("usage_records.hold_id", m("UsageRecord"), "hold_id", "CreditHold");
  uniq("usage_records (merchant, hold)", m("UsageRecord"), (r) => `${text(r, "merchant_id")}/${text(r, "hold_id")}`);
  uniq("usage_records provider_call_id (global)", m("UsageRecord"), (r) => (r.provider_call_id ? `${text(r, "provider")}/${text(r, "model")}/${display(r.provider_call_id)}` : null));
  for (const r of m("UsageRecord")) {
    chk("CHECK usage_records_status_valid", ["PENDING", "SETTLED", "NO_CHARGE", "PENDING_RECONCILIATION"].includes(text(r, "status")), () => text(r, "status"));
    chk("CHECK usage_records_charge_nonnegative", number(r, "charge_minor") >= 0, () => text(r, "id"));
  }
  fk("usage_charge_lines.usage_id", m("UsageChargeLine"), "usage_id", "UsageRecord");
  fk("usage_charge_lines.rate_id", m("UsageChargeLine"), "rate_id", "ServiceRate", false);
  uniq("usage_charge_lines (merchant, usage, category)", m("UsageChargeLine"), (r) => `${text(r, "merchant_id")}/${text(r, "usage_id")}/${text(r, "category")}`);
  const CATS = ["LLM_INPUT_TOKENS", "LLM_OUTPUT_TOKENS", "EMBEDDING_TOKENS", "IMAGE_PROCESSING", "SLIP_CHECK"];
  for (const r of m("UsageChargeLine")) {
    chk("CHECK usage_charge_lines_category_valid", CATS.includes(text(r, "category")), () => text(r, "category"));
    chk("CHECK usage_charge_lines_nonnegative/positive", number(r, "reserved_units") >= 0 && number(r, "billable_units") >= 0 && number(r, "unit_price_minor") >= 0 && number(r, "charge_minor") >= 0 && number(r, "units_per_price") > 0, () => text(r, "id"));
    const rate = index.ServiceRate!.get(text(r, "rate_id"));
    chk("INFO charge line snapshot = rate", !rate || (rate.category === text(r, "category") && Number(rate.price_minor) === Number(number(r, "unit_price_minor")) && Number(rate.units_per_price) === Number(number(r, "units_per_price"))), () => text(r, "id"));
  }
  for (const r of m("ServiceRate")) {
    chk("CHECK service_rates_category_valid", CATS.includes(text(r, "category")), () => text(r, "category"));
    chk("CHECK service_rates positive", number(r, "price_minor") >= 0 && number(r, "units_per_price") > 0 && number(r, "version") > 0, () => text(r, "id"));
  }
  uniq("service_rates (provider, model, category, version)", m("ServiceRate"), (r) => `${text(r, "provider")}/${text(r, "model")}/${text(r, "category")}/${number(r, "version")}`);
  fk("service_rates.published_by_role_id", m("ServiceRate"), "published_by_role_id", "PlatformRole", false);
  fk("credit_ledger.wallet_id", m("CreditLedger"), "wallet_id", "CreditWallet");
  fk("credit_ledger.topup_id", m("CreditLedger"), "topup_id", "CreditTopUp");
  fk("credit_ledger.hold_id", m("CreditLedger"), "hold_id", "CreditHold");
  fk("credit_ledger.usage_id", m("CreditLedger"), "usage_id", "UsageRecord");
  fk("credit_ledger.actor_user_id", m("CreditLedger"), "actor_user_id", "UserAccount", false);
  uniq("credit_ledger (merchant, effect_key)", m("CreditLedger"), (r) => `${text(r, "merchant_id")}/${text(r, "effect_key")}`);
  const wsum = new Map<string, [number, number]>();
  for (const r of m("CreditLedger")) {
    const k = text(r, "kind"), b = Number(number(r, "balance_delta")), h = Number(number(r, "held_delta"));
    chk("CHECK credit_ledger_kind_effect", (k === "TOPUP" && b > 0 && h === 0 && !!r.topup_id) || (k === "HOLD" && b === 0 && h > 0 && !!r.hold_id) ||
      (k === "HOLD_RELEASE" && b === 0 && h < 0 && !!r.hold_id) || (k === "CHARGE" && b < 0 && h === b && !!r.hold_id && !!r.usage_id) ||
      (k === "CORRECTION" && (b !== 0 || h !== 0) && !!r.actor_user_id), () => `${text(r, "id")} ${k} ${b}/${h}`);
    const s = wsum.get(text(r, "wallet_id")) ?? [0, 0];
    wsum.set(text(r, "wallet_id"), [s[0] + b, s[1] + h]);
  }
  for (const w of m("CreditWallet")) {
    const [b, h] = wsum.get(text(w, "id")) ?? [0, 0];
    chk("INFO wallet balance = sum(ledger balance_delta)", Number(number(w, "balance_minor")) === b, () => `${text(w, "id")} wallet ${number(w, "balance_minor")} vs ledger ${b}`);
    chk("INFO wallet held = sum(ledger held_delta)", Number(number(w, "held_minor")) === h, () => `${text(w, "id")} wallet ${number(w, "held_minor")} vs ledger ${h}`);
  }
  // knowledge
  uniq("knowledge_items (merchant, family, version)", m("KnowledgeItem"), (r) => `${text(r, "merchant_id")}/${text(r, "family_id")}/${number(r, "version")}`);
  uniq("knowledge_items one current per family", m("KnowledgeItem").filter((r) => r.is_current), (r) => `${text(r, "merchant_id")}/${text(r, "family_id")}`);
  for (const r of m("KnowledgeItem")) chk("CHECK knowledge_items_approved_has_approver", text(r, "status") !== "APPROVED" || (!!r.approved_by_member_id && !!r.approved_at), () => text(r, "id"));
  // observability
  const SERVICES = ["FRONTEND", "BACKEND", "POSTGRESQL", "OPENAI", "LINE", "R2", "RAG", "CREDIT_BILLING", "SCHEDULER"];
  const OUTCOMES = ["SUCCESS", "TERMINAL_FAILURE", "QUEUED", "RUNNING", "POLICY_BLOCKED", "HUMAN_HANDOFF", "UNKNOWN"];
  uniq("operational_attempts store key", m("OperationalAttempt"), (r) => [text(r, "merchant_id"), text(r, "service"), text(r, "operation_type"), text(r, "operation_id"), number(r, "attempt_no"), number(r, "observation_no")].join("/"));
  for (const r of m("OperationalAttempt")) {
    chk("CHECK operational_attempts_service_valid", SERVICES.includes(text(r, "service")), () => text(r, "service"));
    chk("CHECK operational_attempts_outcome_valid", OUTCOMES.includes(text(r, "outcome")), () => text(r, "outcome"));
    chk("CHECK operational_attempts_reason_required", ["SUCCESS", "QUEUED", "RUNNING"].includes(text(r, "outcome")) || r.reason_code != null, () => `${text(r, "id")} ${text(r, "outcome")}`);
    chk("CHECK operational_attempts_policy_attempt ((attempt_no=0) = (outcome=POLICY_BLOCKED))", (number(r, "attempt_no") === 0) === (text(r, "outcome") === "POLICY_BLOCKED"), () => `${text(r, "id")} ${text(r, "outcome")} attempt_no=${number(r, "attempt_no")}`);
    chk("CHECK operational_attempts_started", r.started_at == null || r.started_at <= text(r, "observed_at"), () => text(r, "id"));
    chk("CHECK operational_attempts_scope", (text(r, "scope") === "STORE") === (r.merchant_id != null), () => text(r, "id"));
  }
  for (const r of m("PlatformCostObservation")) {
    chk("CHECK platform_cost_amount_unknown", (r.amount_minor == null) === (r.value_status === "UNKNOWN"), () => text(r, "id"));
    chk("CHECK platform_cost_source_ref", /^[A-Za-z0-9._:-]{1,120}$/.test(text(r, "source_ref")), () => text(r, "source_ref"));
    chk("CHECK platform_cost_currency", (r.amount_minor == null || r.currency != null) && (r.currency == null || /^[A-Z]{3}$/.test(text(r, "currency"))), () => text(r, "id"));
    chk("CHECK platform_cost_period", text(r, "period_end_at") > text(r, "period_start_at"), () => text(r, "id"));
  }
}

// ---------------------------------------------------------------------------------------------------------
// Accounts (local-only passwords -> Argon2id hashes; never logged)
// ---------------------------------------------------------------------------------------------------------
function readAccounts(): Map<string, { email: string; password: string; role: string }> {
  const lines = readFileSync(join(DATASET, "DEMO-ACCOUNTS.md"), "utf8").split(/\r?\n/).filter((l) => l.startsWith("|") && !l.includes("---"));
  const out = new Map<string, { email: string; password: string; role: string }>();
  for (const l of lines.slice(1)) {
    const c = l.split("|").slice(1, -1).map((s) => s.trim().replace(/`/g, ""));
    if (c.length >= 5) out.set(c[4]!, { email: c[0]!, password: c[1]!, role: c[2]! });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Database import
// ---------------------------------------------------------------------------------------------------------
const CHUNK = 1500;
type Counts = Record<string, number>;
const inserted: Counts = {};

async function insertNew(c: pg.Client, entity: string, rows: Row[], override?: (r: Row) => Row): Promise<string[]> {
  const table = TABLE[entity]!;
  if (!rows.length) return [];
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK).map((r) => (override ? override(r) : r));
    const cols = [...new Set(chunk.flatMap((r) => Object.keys(r)))];
    const list = cols.map((x) => `"${x}"`).join(", ");
    const res = await c.query<{ id: string }>(
      `INSERT INTO ${table} (${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb) r ` +
        `WHERE NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.id = r.id) RETURNING id`,
      [JSON.stringify(chunk)],
    );
    out.push(...res.rows.map((x) => x.id));
  }
  inserted[entity] = (inserted[entity] ?? 0) + out.length;
  return out;
}

async function tx<T>(c: pg.Client, ctx: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  await c.query("BEGIN");
  try {
    for (const [k, v] of Object.entries(ctx)) await c.query("SELECT set_config($1, $2, true)", [k, v]);
    const r = await fn();
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}

async function columnsCheck(c: pg.Client) {
  for (const [e, t] of Object.entries(TABLE)) {
    const { rows } = await c.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1", [t]);
    const have = new Set(rows.map((r) => r.column_name));
    if (!have.size) throw new Error(`table ${t} does not exist (run prisma migrate deploy on aba_demo first)`);
    const unknown = Object.keys(M[e]![0] ?? {}).filter((k) => !have.has(k));
    if (unknown.length) throw new Error(`${e}: dataset columns not in ${t}: ${unknown.join(", ")}`);
  }
}

async function importAll(c: pg.Client) {
  await columnsCheck(c);
  // Existing-data guards (guide: abort on conflicts with non-demo rows; never move/reset).
  const accounts = readAccounts();
  for (const u of M.UserAccount!) {
    const { rows } = await c.query<{ id: string }>("SELECT id FROM user_accounts WHERE email = $1", [text(u, "email")]);
    if (rows.length && rows[0]!.id !== text(u, "id")) throw new Error(`user ${text(u, "email")} exists with a different id; aborting (no reset/move)`);
    if (!accounts.has(text(u, "id"))) throw new Error(`DEMO-ACCOUNTS.md has no entry for user id ${text(u, "id")}`);
    if (accounts.get(text(u, "id"))!.email.toLowerCase() !== text(u, "email").toLowerCase()) throw new Error(`DEMO-ACCOUNTS.md email mismatch for ${text(u, "id")}`);
  }
  const foreign = await c.query<{ n: number }>("SELECT count(*)::int n FROM merchants WHERE slug NOT LIKE 'aba-demo-%'");
  if (foreign.rows[0]!.n > 0) throw new Error("aba_demo contains non-demo merchants; refusing");

  // 1) platform scope
  await tx(c, { "app.platform_costs": "on" }, async () => {
    const existing = new Set((await c.query<{ id: string }>("SELECT id FROM user_accounts")).rows.map((r) => text(r, "id")));
    const users: Row[] = [];
    for (const u of M.UserAccount!) {
      users.push(existing.has(text(u, "id")) ? u : { ...u, password_hash: await hashPassword(accounts.get(text(u, "id"))!.password) });
    }
    await insertNew(c, "UserAccount", users);
    await insertNew(c, "PlatformRole", M.PlatformRole!);
    await insertNew(c, "ServiceRate", M.ServiceRate!);
    await insertNew(c, "PlatformCostObservation", M.PlatformCostObservation!);
  });

  // 2) one transaction per store (merchant + OWNER membership together; all-or-none per tenant)
  for (const mer of M.Merchant!) {
    await tx(c, { "app.merchant_id": text(mer, "id") }, async () => {
      await insertNew(c, "Merchant", [mer]);
      await insertNew(c, "MerchantMember", M.MerchantMember!.filter((r) => text(r, "merchant_id") === text(mer, "id")));
      for (const e of TENANT_ORDER) {
        const rows = M[e]!.filter((r) => text(r, "merchant_id") === text(mer, "id"));
        if (e === "Order") {
          // Order lines are frozen once an order leaves DRAFT: insert DRAFT, add lines, then apply final state.
          const fresh = await insertNew(c, "Order", rows, (r) => ({ ...r, state: "DRAFT", shipping_minor: null, total_minor: 0, version: 1 }));
          const items = M.OrderItem!.filter((r) => text(r, "merchant_id") === text(mer, "id"));
          await insertNew(c, "OrderItem", items);
          if (fresh.length) {
            const set = new Set(fresh);
            const finals = rows.filter((r) => set.has(text(r, "id"))).map((r) => ({ id: text(r, "id"), state: text(r, "state"), shipping_minor: r.shipping_minor, total_minor: number(r, "total_minor"), version: number(r, "version") }));
            for (let i = 0; i < finals.length; i += CHUNK)
              await c.query(
                `UPDATE orders o SET state = r.state, shipping_minor = r.shipping_minor, total_minor = r.total_minor, version = r.version ` +
                  `FROM jsonb_populate_recordset(NULL::orders, $1::jsonb) r WHERE o.id = r.id`,
                [JSON.stringify(finals.slice(i, i + CHUNK))],
              );
          }
        } else if (e !== "OrderItem") {
          await insertNew(c, e, rows);
        }
      }
    });
  }
}

async function dbCounts(c: pg.Client): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const add = (k: string, n: number) => (out[k] = (out[k] ?? 0) + n);
  const plat = await tx(c, { "app.platform_costs": "on" }, async () => {
    const r: Record<string, number> = {};
    for (const e of ["UserAccount", "PlatformRole", "ServiceRate", "PlatformCostObservation", "Merchant", "MerchantMember"])
      r[e] = (await c.query<{ n: number }>(`SELECT count(*)::int n FROM ${TABLE[e]}`)).rows[0]!.n;
    return r;
  });
  for (const [k, n] of Object.entries(plat)) add(k, n);
  for (const mer of M.Merchant!) {
    await tx(c, { "app.merchant_id": text(mer, "id") }, async () => {
      for (const e of TENANT_ORDER) add(e, (await c.query<{ n: number }>(`SELECT count(*)::int n FROM ${TABLE[e]}`)).rows[0]!.n);
    });
  }
  return out;
}

function demoUrl(): string {
  const base = process.env.MIGRATION_DATABASE_URL;
  if (!base) throw new Error("MIGRATION_DATABASE_URL is not set (repository-root .env or environment)");
  const u = new URL(base);
  u.pathname = "/aba_demo";
  return u.toString();
}

// ---------------------------------------------------------------------------------------------------------
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run: NODE_ENV is production.");
  validate();
  const blocking = [...viol].filter(([k]) => !k.startsWith("INFO"));
  const info = [...viol].filter(([k]) => k.startsWith("INFO"));
  const summary = {
    dataset: DATASET,
    rows: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.length])),
    adaptations: Object.fromEntries(adaptLog),
    held,
    skipped,
    violations: Object.fromEntries(blocking.map(([k, v]) => [k, v])),
    dataConsistencyNotes: Object.fromEntries(info.map(([k, v]) => [k.replace("INFO ", ""), v])),
  };
  if (REPORT_JSON) writeFileSync(REPORT_JSON, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ rows: summary.rows, adaptations: summary.adaptations, held, skippedCount: skipped.length, skippedByRule: skipped.reduce((a: Record<string, number>, x) => ((a[`${x.field}: ${JSON.stringify(x.value)}`] = (a[`${x.field}: ${JSON.stringify(x.value)}`] ?? 0) + 1), a), {}), blockingViolations: summary.violations, dataConsistencyNotes: summary.dataConsistencyNotes }, null, 2));
  if (blocking.length) throw new Error(`static validation found ${blocking.length} blocking rule violation(s); nothing was written`);
  if (DRY) {
    console.log("DRY RUN: static validation only; no database connection was made.");
    return;
  }

  if (EVIDENCE_DIR) {
    for (const r of raw.EvidenceFile!) {
      const meta = evMap.get(text(r, "id"));
      if (!meta) throw new Error(`evidence-map.json has no entry for ${text(r, "id")}`);
      const bytes = readFileSync(join(DATASET, meta.file));
      if (bytes.length !== Number(number(r, "size_bytes")) || createHash("sha256").update(bytes).digest("hex") !== r.sha256)
        throw new Error(`evidence file ${meta.file} does not match size/sha256`);
      const dest = join(EVIDENCE_DIR, newEvidenceKey(r));
      if (!existsSync(dest)) {
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, bytes, { flag: "wx", mode: 0o600 });
      }
    }
  }

  const url = demoUrl();
  const c = new pg.Client({ connectionString: url, options: "-c TimeZone=UTC" });
  await c.connect();
  try {
    const name = (await c.query<{ d: string }>("SELECT current_database() AS d")).rows[0]!.d;
    if (name !== "aba_demo") throw new Error(`Refusing: connected database is "${name}", not aba_demo`);
    const before = await dbCounts(c);
    await importAll(c);
    const after = await dbCounts(c);
    const expected = Object.fromEntries(Object.keys(TABLE).map((e) => [e, M[e]!.length]));
    const mismatch = Object.entries(expected).filter(([e, n]) => after[e] !== n);
    console.log(JSON.stringify({ database: name, insertedThisRun: inserted, countsBefore: before, countsAfter: after }, null, 2));
    if (mismatch.length) throw new Error(`post-import count mismatch: ${mismatch.map(([e, n]) => `${e} expected ${n} got ${after[e]}`).join("; ")}`);
    console.log("OK: every dataset entity count matches the database.");
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error("IMPORT FAILED:", e instanceof Error ? e.message.split(demoUrlSafe()).join("<url>") : String(e));
  process.exit(1);
});
function demoUrlSafe(): string {
  try { return demoUrl(); } catch { return "\u0000"; }
}
