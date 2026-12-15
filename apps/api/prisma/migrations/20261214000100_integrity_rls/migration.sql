-- Integrity rules Prisma cannot express: CHECK constraints, exclusion constraint, cross-row triggers,
-- append-only history, row-level security and runtime grants.
-- Source: approved Data Dictionary (TASK 002) "Integrity and transaction specification".
-- Status values are only constrained where SRS v1.0 defines them (Order states) or the dictionary
-- fixes a closed set (roles, credential kinds). Other status vocabularies await approved state diagrams.

-- ============================================================
-- 1. CHECK constraints
-- ============================================================

-- Identity
ALTER TABLE user_accounts
  ADD CONSTRAINT user_accounts_session_version_positive CHECK (session_version > 0);
ALTER TABLE platform_roles
  ADD CONSTRAINT platform_roles_role_valid CHECK (role IN ('PLATFORM_OWNER', 'PLATFORM_STAFF'));
ALTER TABLE merchant_members
  ADD CONSTRAINT merchant_members_role_valid CHECK (role IN ('OWNER', 'STAFF'));
ALTER TABLE merchants
  ADD CONSTRAINT merchants_slug_nonblank CHECK (length(btrim(slug)) > 0),
  ADD CONSTRAINT merchants_timezone_nonblank CHECK (length(btrim(timezone)) > 0);
ALTER TABLE merchant_settings
  ADD CONSTRAINT merchant_settings_hold_minutes_range CHECK (hold_minutes BETWEEN 5 AND 120),
  ADD CONSTRAINT merchant_settings_shipping_fee_nonnegative
    CHECK (shipping_fee_minor IS NULL OR shipping_fee_minor >= 0),
  ADD CONSTRAINT merchant_settings_free_shipping_requires_fee
    CHECK (free_shipping_min_subtotal_minor IS NULL
           OR (shipping_fee_minor IS NOT NULL AND free_shipping_min_subtotal_minor >= 0));

-- LINE inbox and credentials
ALTER TABLE sales_channels
  ADD CONSTRAINT sales_channels_config_revision_positive CHECK (config_revision > 0),
  ADD CONSTRAINT sales_channels_active_revision_positive CHECK (active_revision IS NULL OR active_revision > 0);
ALTER TABLE line_credentials
  ADD CONSTRAINT line_credentials_kind_valid CHECK (kind IN ('CHANNEL_SECRET', 'CHANNEL_ACCESS_TOKEN')),
  ADD CONSTRAINT line_credentials_nonce_12_bytes CHECK (octet_length(nonce) = 12),
  ADD CONSTRAINT line_credentials_tag_16_bytes CHECK (octet_length(auth_tag) = 16),
  ADD CONSTRAINT line_credentials_ciphertext_nonempty CHECK (octet_length(ciphertext) > 0),
  ADD CONSTRAINT line_credentials_key_version_nonblank CHECK (length(btrim(key_version)) > 0),
  ADD CONSTRAINT line_credentials_revision_positive CHECK (revision > 0 AND encryption_revision > 0);
ALTER TABLE webhook_events
  ADD CONSTRAINT webhook_events_config_revision_positive CHECK (verified_config_revision > 0);

-- Catalog, inventory and orders
ALTER TABLE products
  ADD CONSTRAINT products_sales_unit_nonblank CHECK (length(btrim(sales_unit)) > 0);
ALTER TABLE product_variants
  ADD CONSTRAINT product_variants_sku_nonblank CHECK (length(btrim(sku)) > 0),
  ADD CONSTRAINT product_variants_price_nonnegative CHECK (price_minor >= 0);
ALTER TABLE inventories
  ADD CONSTRAINT inventories_reserved_within_unsold CHECK (reserved_qty >= 0 AND reserved_qty <= unsold_qty);
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_has_effect CHECK (unsold_delta <> 0 OR reserved_delta <> 0);
ALTER TABLE orders
  ADD CONSTRAINT orders_state_valid CHECK (state IN (
    'DRAFT', 'WAITING_VARIANT', 'RESERVED_WAITING_PAYMENT', 'PAID_WAITING_ADDRESS',
    'READY_TO_SHIP', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
  ADD CONSTRAINT orders_version_positive CHECK (version >= 1),
  ADD CONSTRAINT orders_shipping_nonnegative CHECK (shipping_minor IS NULL OR shipping_minor >= 0),
  ADD CONSTRAINT orders_total_nonnegative CHECK (total_minor >= 0),
  ADD CONSTRAINT orders_shipping_required_after_confirmation CHECK (
    shipping_minor IS NOT NULL
    OR state NOT IN ('RESERVED_WAITING_PAYMENT', 'PAID_WAITING_ADDRESS', 'READY_TO_SHIP', 'SHIPPED', 'COMPLETED'));
ALTER TABLE order_items
  ADD CONSTRAINT order_items_qty_positive CHECK (qty > 0),
  ADD CONSTRAINT order_items_unit_price_nonnegative CHECK (unit_price_minor >= 0),
  ADD CONSTRAINT order_items_sales_unit_snapshot_nonblank CHECK (length(btrim(sales_unit_snapshot)) > 0);
ALTER TABLE order_confirmations
  ADD CONSTRAINT order_confirmations_exactly_one_actor CHECK (num_nonnulls(webhook_event_id, actor_member_id) = 1),
  ADD CONSTRAINT order_confirmations_version_positive CHECK (order_version >= 1);
ALTER TABLE stock_reservations
  ADD CONSTRAINT stock_reservations_qty_positive CHECK (qty > 0);

-- Payment and shipping
ALTER TABLE evidence_files
  ADD CONSTRAINT evidence_files_size_positive CHECK (size_bytes > 0),
  ADD CONSTRAINT evidence_files_sha256_32_bytes CHECK (sha256 IS NULL OR octet_length(sha256) = 32);
ALTER TABLE payments
  ADD CONSTRAINT payments_amount_nonnegative CHECK (amount_minor IS NULL OR amount_minor >= 0),
  ADD CONSTRAINT payments_confirmed_has_evidence CHECK (
    status <> 'CONFIRMED'
    OR (amount_minor IS NOT NULL AND reference IS NOT NULL AND confirmed_at IS NOT NULL));
ALTER TABLE payment_verifications
  ADD CONSTRAINT payment_verifications_amount_nonnegative CHECK (visible_amount_minor IS NULL OR visible_amount_minor >= 0);
ALTER TABLE shipping_records
  ADD CONSTRAINT shipping_records_shipped_requires_tracking CHECK (
    shipped_at IS NULL OR (carrier IS NOT NULL AND tracking_code IS NOT NULL));

-- Knowledge and AI traces
ALTER TABLE knowledge_documents
  ADD CONSTRAINT knowledge_documents_version_positive CHECK (version > 0),
  ADD CONSTRAINT knowledge_documents_size_positive CHECK (size_bytes > 0);
ALTER TABLE knowledge_items
  ADD CONSTRAINT knowledge_items_version_positive CHECK (version > 0),
  ADD CONSTRAINT knowledge_items_effective_window CHECK (
    effective_to IS NULL OR effective_from IS NULL OR effective_to > effective_from),
  ADD CONSTRAINT knowledge_items_approved_has_approver CHECK (
    status <> 'APPROVED' OR (approved_by_member_id IS NOT NULL AND approved_at IS NOT NULL)),
  ADD CONSTRAINT knowledge_items_published_generation_positive CHECK (
    published_index_generation IS NULL OR published_index_generation > 0);
ALTER TABLE knowledge_chunks
  ADD CONSTRAINT knowledge_chunks_generation_ordinal CHECK (index_generation > 0 AND ordinal >= 0),
  ADD CONSTRAINT knowledge_chunks_dimensions_positive CHECK (embedding_dimensions > 0),
  ADD CONSTRAINT knowledge_chunks_embedding_dimensions_match CHECK (
    embedding IS NULL OR vector_dims(embedding) = embedding_dimensions);
ALTER TABLE ai_run_sources
  ADD CONSTRAINT ai_run_sources_rank_positive CHECK (rank >= 1),
  ADD CONSTRAINT ai_run_sources_version_positive CHECK (knowledge_version > 0);
ALTER TABLE ai_tool_traces
  ADD CONSTRAINT ai_tool_traces_sequence_nonnegative CHECK (sequence >= 0);

-- Credit billing
ALTER TABLE credit_wallets
  ADD CONSTRAINT credit_wallets_held_within_balance CHECK (held_minor >= 0 AND held_minor <= balance_minor);
ALTER TABLE credit_top_ups
  ADD CONSTRAINT credit_top_ups_amount_positive CHECK (amount_minor > 0);
ALTER TABLE credit_holds
  ADD CONSTRAINT credit_holds_maximum_nonnegative CHECK (maximum_minor >= 0);
ALTER TABLE usage_records
  ADD CONSTRAINT usage_records_charge_nonnegative CHECK (charge_minor >= 0);
ALTER TABLE usage_charge_lines
  ADD CONSTRAINT usage_charge_lines_nonnegative CHECK (
    reserved_units >= 0 AND billable_units >= 0 AND unit_price_minor >= 0 AND charge_minor >= 0),
  ADD CONSTRAINT usage_charge_lines_units_per_price_positive CHECK (units_per_price > 0);
ALTER TABLE service_rates
  ADD CONSTRAINT service_rates_price_nonnegative CHECK (price_minor >= 0),
  ADD CONSTRAINT service_rates_units_per_price_positive CHECK (units_per_price > 0),
  ADD CONSTRAINT service_rates_version_positive CHECK (version > 0),
  ADD CONSTRAINT service_rates_effective_window CHECK (effective_to IS NULL OR effective_to > effective_from),
  ADD CONSTRAINT service_rates_no_overlap EXCLUDE USING gist (
    provider WITH =, model WITH =, category WITH =,
    tstzrange(effective_from, effective_to, '[)') WITH &&);

-- Reports
ALTER TABLE report_schedules
  ADD CONSTRAINT report_schedules_max_sends_positive CHECK (max_sends_per_run > 0),
  ADD CONSTRAINT report_schedules_timezone_nonblank CHECK (length(btrim(timezone)) > 0);
ALTER TABLE store_reports
  ADD CONSTRAINT store_reports_window_ordered CHECK (window_start_at < cutoff_at),
  ADD CONSTRAINT store_reports_timezone_nonblank CHECK (length(btrim(timezone_snapshot)) > 0);
ALTER TABLE report_deliveries
  ADD CONSTRAINT report_deliveries_attempts_nonnegative CHECK (attempt_count >= 0);

-- ============================================================
-- 2. Cross-row integrity triggers
-- ============================================================

-- Session version never decreases (revocation counter).
CREATE FUNCTION trg_session_version_monotonic() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.session_version < OLD.session_version THEN
    RAISE EXCEPTION 'session_version cannot decrease' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER user_accounts_session_version_monotonic
  BEFORE UPDATE OF session_version ON user_accounts
  FOR EACH ROW EXECUTE FUNCTION trg_session_version_monotonic();

-- Merchant.owner_id must match exactly one active OWNER membership (checked at commit).
CREATE FUNCTION assert_merchant_owner(p_merchant uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_owner uuid;
BEGIN
  SELECT owner_id INTO v_owner FROM merchants WHERE id = p_merchant;
  IF v_owner IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM merchant_members
                 WHERE merchant_id = p_merchant AND user_id = v_owner
                   AND role = 'OWNER' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'merchant % must have an active OWNER membership for owner_id', p_merchant
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
END $$;
CREATE FUNCTION trg_merchant_owner_from_merchant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM assert_merchant_owner(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION trg_merchant_owner_from_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM assert_merchant_owner(OLD.merchant_id); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM assert_merchant_owner(NEW.merchant_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER merchants_owner_membership
  AFTER INSERT OR UPDATE OF owner_id ON merchants DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION trg_merchant_owner_from_merchant();
CREATE CONSTRAINT TRIGGER merchant_members_owner_membership
  AFTER INSERT OR UPDATE OR DELETE ON merchant_members DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION trg_merchant_owner_from_member();

-- Platform roles and store memberships are disjoint for an account. The no-op UPDATE writes the account
-- row, so concurrent role/membership changes for one account serialize under READ COMMITTED and fail
-- with a serialization error under REPEATABLE READ / SERIALIZABLE instead of both succeeding.
CREATE FUNCTION trg_role_scopes_disjoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
  UPDATE user_accounts SET status = status WHERE id = NEW.user_id;
  IF TG_TABLE_NAME = 'platform_roles' THEN
    IF EXISTS (SELECT 1 FROM merchant_members WHERE user_id = NEW.user_id AND revoked_at IS NULL) THEN
      RAISE EXCEPTION 'account already has an active store membership' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM platform_roles WHERE user_id = NEW.user_id AND revoked_at IS NULL) THEN
      RAISE EXCEPTION 'account already has an active platform role' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER platform_roles_disjoint BEFORE INSERT OR UPDATE ON platform_roles
  FOR EACH ROW EXECUTE FUNCTION trg_role_scopes_disjoint();
CREATE TRIGGER merchant_members_disjoint BEFORE INSERT OR UPDATE ON merchant_members
  FOR EACH ROW EXECUTE FUNCTION trg_role_scopes_disjoint();

-- Order lines are frozen once the order leaves DRAFT / WAITING_VARIANT. Both the old and the new parent
-- order are checked and share-locked, so a line can neither be moved out of a confirmed order nor be
-- written while a concurrent transaction confirms the order. A missing/invisible order also fails.
CREATE FUNCTION assert_order_lines_editable(p_merchant uuid, p_order uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
  SELECT state INTO v_state FROM orders WHERE merchant_id = p_merchant AND id = p_order FOR SHARE;
  IF v_state IS NULL OR v_state NOT IN ('DRAFT', 'WAITING_VARIANT') THEN
    RAISE EXCEPTION 'order lines cannot change in state %', COALESCE(v_state, 'UNKNOWN')
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
END $$;
CREATE FUNCTION trg_order_items_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM assert_order_lines_editable(OLD.merchant_id, OLD.order_id); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM assert_order_lines_editable(NEW.merchant_id, NEW.order_id); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_items_frozen BEFORE INSERT OR UPDATE OR DELETE ON order_items
  FOR EACH ROW EXECUTE FUNCTION trg_order_items_frozen();

-- A message linked to an order must belong to the same customer as its conversation.
CREATE FUNCTION trg_message_order_customer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.order_id IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM orders o JOIN conversations c
      ON c.merchant_id = o.merchant_id AND c.customer_id = o.customer_id
    WHERE o.merchant_id = NEW.merchant_id AND o.id = NEW.order_id AND c.id = NEW.conversation_id) THEN
    RAISE EXCEPTION 'message order and conversation belong to different customers'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER messages_order_customer BEFORE INSERT OR UPDATE OF order_id, conversation_id ON messages
  FOR EACH ROW EXECUTE FUNCTION trg_message_order_customer();

-- A reservation's item, inventory and confirmation must describe the same variant and order.
CREATE FUNCTION trg_reservation_consistent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM order_items oi
      JOIN inventories inv ON inv.merchant_id = oi.merchant_id AND inv.variant_id = oi.variant_id
      JOIN order_confirmations oc ON oc.merchant_id = oi.merchant_id AND oc.order_id = oi.order_id
    WHERE oi.merchant_id = NEW.merchant_id AND oi.id = NEW.order_item_id
      AND inv.id = NEW.inventory_id AND oc.id = NEW.confirmation_id) THEN
    RAISE EXCEPTION 'reservation item, inventory and confirmation do not match'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_reservations_consistent
  BEFORE INSERT OR UPDATE OF order_item_id, inventory_id, confirmation_id ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION trg_reservation_consistent();

-- A stock movement tied to an order line must move that line's variant.
CREATE FUNCTION trg_movement_item_variant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.order_item_id IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM order_items oi JOIN inventories inv
      ON inv.merchant_id = oi.merchant_id AND inv.variant_id = oi.variant_id
    WHERE oi.merchant_id = NEW.merchant_id AND oi.id = NEW.order_item_id AND inv.id = NEW.inventory_id) THEN
    RAISE EXCEPTION 'stock movement inventory does not match the order line variant'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movements_item_variant BEFORE INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION trg_movement_item_variant();

-- A report delivery's report and recipient must share the same schedule.
CREATE FUNCTION trg_delivery_same_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM store_reports r JOIN report_recipients rr
      ON rr.merchant_id = r.merchant_id AND rr.schedule_id = r.schedule_id
    WHERE r.merchant_id = NEW.merchant_id AND r.id = NEW.report_id AND rr.id = NEW.recipient_id) THEN
    RAISE EXCEPTION 'report and recipient belong to different schedules'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER report_deliveries_same_schedule
  BEFORE INSERT OR UPDATE OF report_id, recipient_id ON report_deliveries
  FOR EACH ROW EXECUTE FUNCTION trg_delivery_same_schedule();

-- Append-only histories: no UPDATE or DELETE for any role (retention is a separate, reviewed process).
CREATE FUNCTION trg_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER credit_ledger_entries_append_only BEFORE UPDATE OR DELETE ON credit_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER order_events_append_only BEFORE UPDATE OR DELETE ON order_events
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER credit_ledger_entries_no_truncate BEFORE TRUNCATE ON credit_ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER order_events_no_truncate BEFORE TRUNCATE ON order_events
  FOR EACH STATEMENT EXECUTE FUNCTION trg_append_only();

-- Identity columns that cross-row checks rely on cannot change after insert, so updating a parent row
-- cannot invalidate a child that was checked earlier (message/order customer, reservation variant,
-- delivery schedule, line order/variant).
CREATE FUNCTION trg_immutable_columns() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE col text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF to_jsonb(NEW) -> col IS DISTINCT FROM to_jsonb(OLD) -> col THEN
      RAISE EXCEPTION '%.% cannot be changed', TG_TABLE_NAME, col USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER orders_immutable BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'customer_id');
CREATE TRIGGER conversations_immutable BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'customer_id', 'channel_id');
CREATE TRIGGER inventories_immutable BEFORE UPDATE ON inventories
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'variant_id');
CREATE TRIGGER order_items_immutable BEFORE UPDATE ON order_items
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'order_id');
CREATE TRIGGER store_reports_immutable BEFORE UPDATE ON store_reports
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns(
    'merchant_id', 'schedule_id', 'business_date', 'slot_key', 'timezone_snapshot', 'window_start_at', 'cutoff_at');
CREATE TRIGGER report_recipients_immutable BEFORE UPDATE ON report_recipients
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'schedule_id', 'member_id', 'channel_id');
CREATE TRIGGER stock_reservations_immutable BEFORE UPDATE ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'order_item_id', 'inventory_id', 'confirmation_id', 'qty');
CREATE TRIGGER report_deliveries_immutable BEFORE UPDATE ON report_deliveries
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'report_id', 'recipient_id', 'retry_key');

-- ============================================================
-- 3. Row-level security (deny by default)
-- ============================================================
-- The application sets the tenant per transaction: SELECT set_config('app.merchant_id', '<uuid>', true).
-- Unset or empty context matches no rows. FORCE applies the policies to the table owner as well.
-- Not covered (resolved before a tenant is known, or platform-wide): user_accounts, provider_identities,
-- platform_roles, platform_invites, merchants, merchant_members, merchant_invites, service_rates, audit_logs.
-- Those rely on application authorization and are documented as such.

CREATE FUNCTION app_current_merchant_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.merchant_id', true), '')::uuid
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'merchant_settings', 'sales_channels', 'line_credentials', 'webhook_events', 'customers',
    'customer_identities', 'conversations', 'messages', 'products', 'product_variants', 'inventories',
    'stock_movements', 'orders', 'order_items', 'order_confirmations', 'stock_reservations', 'order_events',
    'evidence_files', 'payments', 'payment_verifications', 'shipping_records', 'knowledge_documents',
    'knowledge_items', 'knowledge_chunks', 'ai_runs', 'ai_run_sources', 'ai_tool_traces', 'support_cases',
    'support_case_events', 'credit_wallets', 'credit_top_ups', 'service_entitlements', 'credit_holds',
    'usage_records', 'usage_charge_lines', 'credit_ledger_entries', 'report_schedules', 'report_recipients',
    'store_reports', 'report_deliveries']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (merchant_id = app_current_merchant_id()) '
                   'WITH CHECK (merchant_id = app_current_merchant_id())', t);
  END LOOP;
END $$;

-- Webhook ingress: before the tenant is known, a request may read only the channel row whose
-- unguessable webhook_binding it presents (SELECT only). Set it transaction-locally only
-- (PrismaService.withWebhookBinding). Signature checks happen in the application.
CREATE POLICY webhook_binding_lookup ON sales_channels FOR SELECT
  USING (webhook_binding = NULLIF(current_setting('app.webhook_binding', true), '')::uuid);

-- Audit log: a store sees and writes only its own entries; platform entries (merchant_id NULL) can be
-- appended without a store context but are not readable by the runtime role. Platform audit reads
-- need a dedicated sanitized projection (platform module, not in this task).
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_logs
  USING (merchant_id = app_current_merchant_id())
  WITH CHECK (merchant_id = app_current_merchant_id());
CREATE POLICY platform_append ON audit_logs FOR INSERT
  WITH CHECK (merchant_id IS NULL AND app_current_merchant_id() IS NULL);

-- ============================================================
-- 4. Runtime grants (deny by default)
-- ============================================================
-- Privileges go to the NOLOGIN group role aba_runtime, provisioned before migrations in every
-- environment; the runtime login role is a member. The migration fails if the role is missing.
-- DELETE is not granted except where removal is part of normal editing: draft order lines and
-- superseded knowledge chunks. History and accounting rows are retained or redacted by a separate,
-- reviewed retention process, never deleted by the running API.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aba_runtime') THEN
    RAISE EXCEPTION 'role aba_runtime must exist before migrating (see database setup docs)';
  END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO aba_runtime;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO aba_runtime;
GRANT DELETE ON order_items, knowledge_chunks TO aba_runtime;
REVOKE UPDATE ON credit_ledger_entries, audit_logs, stock_movements, order_events FROM aba_runtime;
REVOKE ALL ON _prisma_migrations FROM aba_runtime;
GRANT EXECUTE ON FUNCTION app_current_merchant_id(), assert_merchant_owner(uuid),
  assert_order_lines_editable(uuid, uuid) TO aba_runtime;
-- Future tables still need RLS and grant review in their own migration; this default covers reads/writes only.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO aba_runtime;
