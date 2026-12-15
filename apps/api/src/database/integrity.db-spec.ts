/**
 * DATABASE-LEVEL integrity tests (real PostgreSQL, isolated test database, runtime role).
 * They prove what PostgreSQL itself enforces: keys, composite tenant foreign keys, CHECK constraints,
 * triggers, row-level security and grants. They do NOT test application authorization (sessions, roles,
 * API guards), which does not exist yet.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { config } from "dotenv";
import pg from "pg";

config({ path: "../../.env", quiet: true });

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const U = { ownerA: id(1), ownerB: id(2), staffA: id(3), platformOwner: id(4), loner: id(5) };
const A = id(101);
const B = id(102);
const T = {
  memberOwnerA: id(201),
  memberOwnerB: id(202),
  memberStaffA: id(203),
  channelA: id(301),
  channelB: id(302),
  custA1: id(401),
  custA2: id(402),
  custB1: id(403),
  convA1: id(501),
  convA2: id(502),
  convB1: id(503),
  productA: id(601),
  productB: id(602),
  variantA: id(611),
  variantB: id(612),
  invA: id(621),
  invB: id(622),
  orderA1: id(701),
  orderA2: id(702),
};

let db: pg.Client;

type PgError = Error & { code?: string };

/** Runs statements in one transaction with an optional tenant context, then commits. */
async function inTx<T>(merchantId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    if (merchantId) await db.query("SELECT set_config('app.merchant_id', $1, true)", [merchantId]);
    const result = await fn();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

/** Asserts that the statements fail with the given SQLSTATE; nothing is committed. */
async function expectRejected(merchantId: string | null, code: string, fn: () => Promise<unknown>) {
  let error: PgError | undefined;
  try {
    await inTx(merchantId, fn);
  } catch (e) {
    error = e as PgError;
  }
  expect(error?.code).toBe(code);
}

const q = (sql: string, params: unknown[] = []) => db.query(sql, params);

const FK = "23503";
const RESTRICT = "23001"; // ON DELETE RESTRICT
const UNIQUE = "23505";
const CHECK = "23514";
const INTEGRITY = "23000";
const DENIED = "42501"; // row-level security violation or missing privilege

beforeAll(async () => {
  db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();

  // Global identity rows (no RLS on these tables). Other suites may have left an active Platform Owner.
  await inTx(null, async () => {
    await q(
      "UPDATE platform_roles SET revoked_at = now() WHERE role = 'PLATFORM_OWNER' AND revoked_at IS NULL",
    );
    for (const [uid, email] of [
      [U.ownerA, "owner.a@example.test"],
      [U.ownerB, "owner.b@example.test"],
      [U.staffA, "staff.a@example.test"],
      [U.platformOwner, "platform@example.test"],
      [U.loner, "loner@example.test"],
    ]) {
      await q("INSERT INTO user_accounts (id, email) VALUES ($1, $2)", [uid, email]);
    }
    await q("INSERT INTO platform_roles (id, user_id, role) VALUES ($1, $2, 'PLATFORM_OWNER')", [
      id(901),
      U.platformOwner,
    ]);
    for (const [mid, owner, slug, member] of [
      [A, U.ownerA, "store-a", T.memberOwnerA],
      [B, U.ownerB, "store-b", T.memberOwnerB],
    ]) {
      await q("INSERT INTO merchants (id, owner_id, name, slug) VALUES ($1, $2, $3, $3)", [
        mid,
        owner,
        slug,
      ]);
      await q(
        "INSERT INTO merchant_members (id, merchant_id, user_id, role) VALUES ($1, $2, $3, 'OWNER')",
        [member, mid, owner],
      );
    }
    await q(
      "INSERT INTO merchant_members (id, merchant_id, user_id, role) VALUES ($1, $2, $3, 'STAFF')",
      [T.memberStaffA, A, U.staffA],
    );
  });

  // Tenant rows, each written under its own store context.
  const seedStore = async (
    m: string,
    s: {
      channel: string;
      customers: string[];
      convs: [string, string][];
      product: string;
      variant: string;
      inv: string;
      price: number;
      stock: number;
    },
  ) =>
    inTx(m, async () => {
      await q(
        "INSERT INTO sales_channels (id, merchant_id, webhook_binding) VALUES ($1, $2, gen_random_uuid())",
        [s.channel, m],
      );
      for (const c of s.customers)
        await q("INSERT INTO customers (id, merchant_id) VALUES ($1, $2)", [c, m]);
      for (const [conv, cust] of s.convs) {
        await q(
          "INSERT INTO conversations (id, merchant_id, customer_id, channel_id) VALUES ($1, $2, $3, $4)",
          [conv, m, cust, s.channel],
        );
      }
      await q(
        "INSERT INTO products (id, merchant_id, name, sales_unit) VALUES ($1, $2, 'Tee', 'piece')",
        [s.product, m],
      );
      await q(
        "INSERT INTO product_variants (id, merchant_id, product_id, sku, label, price_minor, is_default) VALUES ($1, $2, $3, 'TEE-BLK-M', 'Black M', $4, true)",
        [s.variant, m, s.product, s.price],
      );
      await q(
        "INSERT INTO inventories (id, merchant_id, variant_id, unsold_qty) VALUES ($1, $2, $3, $4)",
        [s.inv, m, s.variant, s.stock],
      );
    });
  await seedStore(A, {
    channel: T.channelA,
    customers: [T.custA1, T.custA2],
    convs: [
      [T.convA1, T.custA1],
      [T.convA2, T.custA2],
    ],
    product: T.productA,
    variant: T.variantA,
    inv: T.invA,
    price: 25000,
    stock: 10,
  });
  await seedStore(B, {
    channel: T.channelB,
    customers: [T.custB1],
    convs: [[T.convB1, T.custB1]],
    product: T.productB,
    variant: T.variantB,
    inv: T.invB,
    price: 19900,
    stock: 3,
  });

  await inTx(A, async () => {
    await q(
      "INSERT INTO orders (id, merchant_id, customer_id, conversation_id, number) VALUES ($1, $2, $3, $4, 'A-0001')",
      [T.orderA1, A, T.custA1, T.convA1],
    );
    await q(
      "INSERT INTO order_items (merchant_id, order_id, variant_id, sku_snapshot, name_snapshot, sales_unit_snapshot, unit_price_minor, qty) VALUES ($1, $2, $3, 'TEE-BLK-M', 'Tee', 'piece', 25000, 1)",
      [A, T.orderA1, T.variantA],
    );
  });
});

afterAll(async () => {
  await db.end();
});

describe("runtime connection", () => {
  it("connects as a role without superuser or BYPASSRLS that is a member of aba_runtime", async () => {
    const { rows } = await q(
      `SELECT r.rolsuper, r.rolbypassrls, pg_has_role(current_user, 'aba_runtime', 'MEMBER') AS runtime_member
         FROM pg_roles r WHERE r.rolname = current_user`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, runtime_member: true });
  });

  it("has pgvector, citext and btree_gist available", async () => {
    const { rows } = await q(
      "SELECT extname FROM pg_extension WHERE extname IN ('vector','citext','btree_gist') ORDER BY 1",
    );
    expect(rows.map((r: { extname: string }) => r.extname)).toEqual([
      "btree_gist",
      "citext",
      "vector",
    ]);
  });

  it("cannot read the migration history table", async () => {
    await expectRejected(null, DENIED, () => q("SELECT * FROM _prisma_migrations"));
  });
});

describe("row-level security (tenant isolation at the database)", () => {
  it("returns no tenant rows when no store context is set", async () => {
    const { rows } = await inTx(null, () => q("SELECT id FROM products"));
    expect(rows).toHaveLength(0);
  });

  it("shows only the current store's rows", async () => {
    const a = await inTx(A, () =>
      q("SELECT merchant_id FROM product_variants WHERE sku = 'TEE-BLK-M'"),
    );
    const b = await inTx(B, () =>
      q("SELECT merchant_id FROM product_variants WHERE sku = 'TEE-BLK-M'"),
    );
    expect(a.rows).toEqual([{ merchant_id: A }]);
    expect(b.rows).toEqual([{ merchant_id: B }]);
  });

  it("rejects writing a row for another store", async () => {
    await expectRejected(A, DENIED, () =>
      q("INSERT INTO customers (merchant_id) VALUES ($1)", [B]),
    );
  });

  it("rejects tenant writes without a store context", async () => {
    await expectRejected(null, DENIED, () =>
      q("INSERT INTO customers (merchant_id) VALUES ($1)", [A]),
    );
  });

  it("cannot move a row to another store", async () => {
    const result = await inTx(A, () =>
      q("UPDATE customers SET merchant_id = $1 WHERE id = $2", [B, T.custA1]),
    ).catch((e: PgError) => e);
    expect((result as PgError).code).toBe(DENIED);
  });

  it("allows webhook ingress to read only the channel matching its binding", async () => {
    const binding = await inTx(A, () =>
      db.query<{ webhook_binding: string }>(
        "SELECT webhook_binding FROM sales_channels WHERE id = $1",
        [T.channelA],
      ),
    );
    const found = await inTx(null, async () => {
      await q("SELECT set_config('app.webhook_binding', $1, true)", [
        binding.rows[0]?.webhook_binding,
      ]);
      return q("SELECT id, merchant_id FROM sales_channels");
    });
    expect(found.rows).toEqual([{ id: T.channelA, merchant_id: A }]);
  });
});

describe("composite tenant foreign keys (invalid cross-tenant relationships)", () => {
  it("rejects an order line pointing at another store's variant", async () => {
    await expectRejected(A, FK, async () => {
      await q(
        "INSERT INTO orders (id, merchant_id, customer_id, number) VALUES ($1, $2, $3, 'A-X1')",
        [id(711), A, T.custA2],
      );
      await q(
        "INSERT INTO order_items (merchant_id, order_id, variant_id, sku_snapshot, name_snapshot, sales_unit_snapshot, unit_price_minor, qty) VALUES ($1, $2, $3, 'TEE-BLK-M', 'Tee', 'piece', 1, 1)",
        [A, id(711), T.variantB],
      );
    });
  });

  it("rejects a nullable reference to another store's conversation but accepts NULL", async () => {
    await expectRejected(A, FK, () =>
      q(
        "INSERT INTO orders (merchant_id, customer_id, conversation_id, number) VALUES ($1, $2, $3, 'A-X2')",
        [A, T.custA1, T.convB1],
      ),
    );
    await expectRejected(A, "OK", async () => {
      await q(
        "INSERT INTO orders (merchant_id, customer_id, conversation_id, number) VALUES ($1, $2, NULL, 'A-X3')",
        [A, T.custA1],
      );
      throw Object.assign(new Error("rollback"), { code: "OK" });
    });
  });

  it("rejects an order whose conversation belongs to a different customer of the same store", async () => {
    await expectRejected(A, FK, () =>
      q(
        "INSERT INTO orders (merchant_id, customer_id, conversation_id, number) VALUES ($1, $2, $3, 'A-X4')",
        [A, T.custA2, T.convA1],
      ),
    );
  });

  it("rejects a support case linking another customer's order", async () => {
    await expectRejected(A, FK, () =>
      q(
        "INSERT INTO support_cases (merchant_id, customer_id, order_id, category, dedup_key, reason) VALUES ($1, $2, $3, 'x', 'k', 'r')",
        [A, T.custA2, T.orderA1],
      ),
    );
  });

  it("rejects a message whose order belongs to a different customer than its conversation", async () => {
    await expectRejected(A, INTEGRITY, () =>
      q(
        "INSERT INTO messages (merchant_id, conversation_id, order_id, direction, sender_type, kind, delivery_status) VALUES ($1, $2, $3, 'IN', 'CUSTOMER', 'TEXT', 'RECEIVED')",
        [A, T.convA2, T.orderA1],
      ),
    );
  });

  it("rejects a customer identity on another store's channel", async () => {
    await expectRejected(A, FK, () =>
      q(
        "INSERT INTO customer_identities (merchant_id, customer_id, channel_id, provider_user_id) VALUES ($1, $2, $3, 'U-test')",
        [A, T.custA1, T.channelB],
      ),
    );
  });

  it("refuses to delete a parent that still has children (ON DELETE RESTRICT, checked as schema owner)", async () => {
    const owner = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
    await owner.connect();
    try {
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.merchant_id', $1, true)", [A]);
      const error = await owner
        .query("DELETE FROM customers WHERE id = $1", [T.custA1])
        .catch((e: PgError) => e);
      expect((error as PgError).code).toBe(RESTRICT);
    } finally {
      await owner.query("ROLLBACK");
      await owner.end();
    }
  });
});

describe("unique constraints", () => {
  it("rejects a duplicate SKU in the same store but the overlapping SKU already exists in both stores", async () => {
    await expectRejected(A, UNIQUE, () =>
      q(
        "INSERT INTO product_variants (merchant_id, product_id, sku, label, price_minor) VALUES ($1, $2, 'TEE-BLK-M', 'dup', 1)",
        [A, T.productA],
      ),
    );
  });

  it("rejects a duplicate LINE webhook event per store", async () => {
    await expectRejected(A, UNIQUE, async () => {
      for (let i = 0; i < 2; i++) {
        await q(
          "INSERT INTO webhook_events (merchant_id, channel_id, provider_event_id, destination, verified_config_revision) VALUES ($1, $2, 'evt-1', 'dest', 1)",
          [A, T.channelA],
        );
      }
    });
  });

  it("rejects a second active owner for a store", async () => {
    await expectRejected(null, UNIQUE, () =>
      q("INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1, $2, 'OWNER')", [
        A,
        U.loner,
      ]),
    );
  });

  it("rejects a second store membership for the same account", async () => {
    await expectRejected(null, INTEGRITY, () =>
      q("INSERT INTO merchant_members (merchant_id, user_id, role) VALUES ($1, $2, 'STAFF')", [
        B,
        U.staffA,
      ]),
    );
  });

  it("rejects a second active platform owner", async () => {
    await expectRejected(null, UNIQUE, () =>
      q("INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_OWNER')", [U.loner]),
    );
  });

  it("treats account email as case-insensitive", async () => {
    await expectRejected(null, UNIQUE, () =>
      q("INSERT INTO user_accounts (email) VALUES ('OWNER.A@EXAMPLE.TEST')"),
    );
  });
});

describe("check constraints", () => {
  const cases: [string, string, string | null, string, unknown[]][] = [
    [
      "reserved stock above unsold stock",
      CHECK,
      A,
      "UPDATE inventories SET reserved_qty = 11 WHERE id = $1",
      [T.invA],
    ],
    [
      "hold minutes outside 5..120",
      CHECK,
      A,
      "INSERT INTO merchant_settings (merchant_id, hold_minutes) VALUES ($1, 200)",
      [A],
    ],
    [
      "free-shipping threshold without a base fee",
      CHECK,
      A,
      "INSERT INTO merchant_settings (merchant_id, free_shipping_min_subtotal_minor) VALUES ($1, 100000)",
      [A],
    ],
    [
      "negative shipping fee",
      CHECK,
      A,
      "INSERT INTO merchant_settings (merchant_id, shipping_fee_minor) VALUES ($1, -1)",
      [A],
    ],
    [
      "order state not defined by the SRS",
      CHECK,
      A,
      "UPDATE orders SET state = 'ISSUE' WHERE id = $1",
      [T.orderA1],
    ],
    [
      "reserved order without a shipping snapshot",
      CHECK,
      A,
      "UPDATE orders SET state = 'RESERVED_WAITING_PAYMENT' WHERE id = $1",
      [T.orderA1],
    ],
    [
      "blank sales unit",
      CHECK,
      A,
      "INSERT INTO products (merchant_id, name, sales_unit) VALUES ($1, 'x', '  ')",
      [A],
    ],
    [
      "zero quantity order line",
      CHECK,
      A,
      "UPDATE order_items SET qty = 0 WHERE order_id = $1",
      [T.orderA1],
    ],
    [
      "credential nonce that is not 12 bytes",
      CHECK,
      A,
      "INSERT INTO line_credentials (merchant_id, channel_id, kind, revision, ciphertext, nonce, auth_tag, key_version) VALUES ($1, $2, 'CHANNEL_SECRET', 1, '\\x01', '\\x0102', '\\x00000000000000000000000000000000', 'k1')",
      [A, T.channelA],
    ],
    [
      "unknown credential kind",
      CHECK,
      A,
      "INSERT INTO line_credentials (merchant_id, channel_id, kind, revision, ciphertext, nonce, auth_tag, key_version) VALUES ($1, $2, 'PASSWORD', 1, '\\x01', '\\x000000000000000000000000', '\\x00000000000000000000000000000000', 'k1')",
      [A, T.channelA],
    ],
    [
      "wallet hold larger than balance",
      CHECK,
      A,
      "INSERT INTO credit_wallets (merchant_id, balance_minor, held_minor) VALUES ($1, 100, 101)",
      [A],
    ],
    [
      "confirmation with neither a customer event nor a staff actor",
      CHECK,
      A,
      "INSERT INTO order_confirmations (merchant_id, order_id, order_version, summary_hash, idempotency_key) VALUES ($1, $2, 1, '\\x00', 'k')",
      [A, T.orderA1],
    ],
    [
      "report window that ends before it starts",
      CHECK,
      A,
      "WITH s AS (INSERT INTO report_schedules (merchant_id, local_time, max_sends_per_run) VALUES ($1, '20:00', 5) RETURNING id) INSERT INTO store_reports (merchant_id, schedule_id, business_date, slot_key, timezone_snapshot, window_start_at, cutoff_at) SELECT $1, id, '2026-12-01', 's1', 'Asia/Bangkok', '2026-12-02', '2026-12-01' FROM s",
      [A],
    ],
    [
      "session version below 1",
      CHECK,
      null,
      "UPDATE user_accounts SET session_version = 0 WHERE id = $1",
      [U.loner],
    ],
  ];
  it.each(cases)("rejects %s", async (_name, code, merchant, sql, params) => {
    await expectRejected(merchant, code, () => q(sql, params));
  });

  it("rejects an embedding whose dimensions differ from embedding_dimensions", async () => {
    await expectRejected(A, CHECK, async () => {
      await q(
        "INSERT INTO knowledge_items (id, merchant_id, family_id, version, kind, title, body) VALUES ($1, $2, gen_random_uuid(), 1, 'FAQ', 't', 'b')",
        [id(801), A],
      );
      await q(
        "INSERT INTO knowledge_chunks (merchant_id, item_id, ordinal, content, embedding, embedding_model, embedding_dimensions, content_hash) VALUES ($1, $2, 0, 'c', '[1,2,3]', 'm', 4, '\\x00')",
        [A, id(801)],
      );
    });
  });
});

describe("integrity triggers", () => {
  it("freezes order lines once the order is confirmed", async () => {
    await inTx(A, async () => {
      await q(
        "INSERT INTO orders (id, merchant_id, customer_id, number, shipping_minor) VALUES ($1, $2, $3, 'A-0002', 0)",
        [T.orderA2, A, T.custA1],
      );
      await q(
        "INSERT INTO order_items (merchant_id, order_id, variant_id, sku_snapshot, name_snapshot, sales_unit_snapshot, unit_price_minor, qty) VALUES ($1, $2, $3, 'TEE-BLK-M', 'Tee', 'piece', 25000, 2)",
        [A, T.orderA2, T.variantA],
      );
      await q("UPDATE orders SET state = 'RESERVED_WAITING_PAYMENT', version = 2 WHERE id = $1", [
        T.orderA2,
      ]);
    });
    await expectRejected(A, INTEGRITY, () =>
      q("UPDATE order_items SET unit_price_minor = 1 WHERE order_id = $1", [T.orderA2]),
    );
    await expectRejected(A, INTEGRITY, () =>
      q("DELETE FROM order_items WHERE order_id = $1", [T.orderA2]),
    );
  });

  it("does not let a line move out of a confirmed order", async () => {
    await expectRejected(A, INTEGRITY, () =>
      q("UPDATE order_items SET order_id = $1 WHERE order_id = $2", [T.orderA1, T.orderA2]),
    );
  });

  it("does not let an order or conversation change customer after creation", async () => {
    await expectRejected(A, INTEGRITY, () =>
      q("UPDATE orders SET customer_id = $1 WHERE id = $2", [T.custA2, T.orderA1]),
    );
    await expectRejected(A, INTEGRITY, () =>
      q("UPDATE conversations SET customer_id = $1 WHERE id = $2", [T.custA2, T.convA1]),
    );
  });

  it("rejects a store whose owner has no active OWNER membership at commit", async () => {
    await expectRejected(null, INTEGRITY, () =>
      q("INSERT INTO merchants (owner_id, name, slug) VALUES ($1, 'No owner', 'no-owner')", [
        U.loner,
      ]),
    );
  });

  it("keeps platform roles and store memberships disjoint", async () => {
    await expectRejected(null, INTEGRITY, () =>
      q("INSERT INTO platform_roles (user_id, role) VALUES ($1, 'PLATFORM_STAFF')", [U.staffA]),
    );
  });

  it("never lets session_version go backwards", async () => {
    await inTx(null, () =>
      q("UPDATE user_accounts SET session_version = 5 WHERE id = $1", [U.loner]),
    );
    await expectRejected(null, CHECK, () =>
      q("UPDATE user_accounts SET session_version = 4 WHERE id = $1", [U.loner]),
    );
  });

  it("rejects overlapping effective periods for the same service rate", async () => {
    await expectRejected(null, "23P01", async () => {
      for (const v of [1, 2]) {
        await q(
          "INSERT INTO service_rates (published_by_role_id, provider, model, category, version, unit, units_per_price, price_minor, effective_from) VALUES ($1, 'p', 'm', 'LLM_INPUT_TOKENS', $2, 'token', 1000, 1, '2026-12-01')",
          [id(901), v],
        );
      }
    });
  });
});

describe("append-only history and runtime grants", () => {
  it("does not let the runtime role delete business history", async () => {
    for (const table of [
      "orders",
      "customers",
      "payments",
      "credit_wallets",
      "merchants",
      "user_accounts",
    ]) {
      await expectRejected(A, DENIED, () => q(`DELETE FROM ${table}`));
    }
  });

  it("does not let the runtime role truncate the ledger", async () => {
    await expectRejected(A, DENIED, () => q("TRUNCATE credit_ledger_entries"));
  });

  it("keeps a store's audit entries invisible to other stores", async () => {
    await inTx(A, () =>
      q(
        "INSERT INTO audit_logs (merchant_id, actor_scope, action, resource_type, outcome) VALUES ($1, 'STORE', 'a-only', 'none', 'OK')",
        [A],
      ),
    );
    const seenByB = await inTx(B, () => q("SELECT 1 FROM audit_logs WHERE action = 'a-only'"));
    const seenByA = await inTx(A, () => q("SELECT 1 FROM audit_logs WHERE action = 'a-only'"));
    expect(seenByB.rows).toHaveLength(0);
    expect(seenByA.rows).toHaveLength(1);
  });

  it("lets the runtime role append to the credit ledger but not rewrite it", async () => {
    await inTx(A, async () => {
      await q("INSERT INTO credit_wallets (id, merchant_id, balance_minor) VALUES ($1, $2, 1000)", [
        id(851),
        A,
      ]);
      await q(
        "INSERT INTO credit_ledger_entries (id, merchant_id, wallet_id, kind, balance_delta, held_delta, effect_key, actor_user_id) VALUES ($1, $2, $3, 'CORRECTION', 1000, 0, 'topup-1', $4)",
        [id(852), A, id(851), U.ownerA],
      );
    });
    await expectRejected(A, DENIED, () =>
      q("UPDATE credit_ledger_entries SET balance_delta = 1 WHERE id = $1", [id(852)]),
    );
    await expectRejected(A, DENIED, () =>
      q("DELETE FROM credit_ledger_entries WHERE id = $1", [id(852)]),
    );
  });

  it("rejects a duplicate ledger effect key (idempotency)", async () => {
    await expectRejected(A, UNIQUE, () =>
      q(
        "INSERT INTO credit_ledger_entries (merchant_id, wallet_id, kind, balance_delta, held_delta, effect_key, actor_user_id) VALUES ($1, $2, 'CORRECTION', 1000, 0, 'topup-1', $3)",
        [A, id(851), U.ownerA],
      ),
    );
  });

  it("does not let the runtime role rewrite audit history", async () => {
    await inTx(null, () =>
      q(
        "INSERT INTO audit_logs (actor_scope, action, resource_type, outcome) VALUES ('SYSTEM', 'test', 'none', 'OK')",
      ),
    );
    await expectRejected(null, DENIED, () => q("UPDATE audit_logs SET outcome = 'X'"));
    await expectRejected(null, DENIED, () => q("DELETE FROM audit_logs"));
  });
});
