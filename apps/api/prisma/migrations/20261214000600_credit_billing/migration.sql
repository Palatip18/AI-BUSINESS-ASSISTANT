-- TASK 008 credit billing vocabulary and ledger correspondence (FR-09, SEC-08). NOT VALID: new rows only.
ALTER TABLE credit_top_ups
  ADD CONSTRAINT credit_top_ups_mode_valid CHECK (mode IN ('SIMULATED_TRANSFER', 'SIMULATED_QR')) NOT VALID,
  ADD CONSTRAINT credit_top_ups_state_valid CHECK (state IN ('PENDING', 'CONFIRMED', 'REJECTED')) NOT VALID,
  ADD CONSTRAINT credit_top_ups_reviewed CHECK ((state = 'PENDING') = (reviewed_at IS NULL)) NOT VALID;
ALTER TABLE credit_holds
  ADD CONSTRAINT credit_holds_state_valid CHECK (state IN ('HELD', 'SETTLED', 'RELEASED')) NOT VALID,
  ADD CONSTRAINT credit_holds_settled CHECK ((state = 'HELD') = (settled_at IS NULL)) NOT VALID;
ALTER TABLE usage_records
  ADD CONSTRAINT usage_records_status_valid
    CHECK (status IN ('PENDING', 'SETTLED', 'NO_CHARGE', 'PENDING_RECONCILIATION')) NOT VALID;
ALTER TABLE service_rates
  ADD CONSTRAINT service_rates_category_valid CHECK (category IN (
    'LLM_INPUT_TOKENS', 'LLM_OUTPUT_TOKENS', 'EMBEDDING_TOKENS', 'IMAGE_PROCESSING', 'SLIP_CHECK')) NOT VALID;
ALTER TABLE usage_charge_lines
  ADD CONSTRAINT usage_charge_lines_category_valid CHECK (category IN (
    'LLM_INPUT_TOKENS', 'LLM_OUTPUT_TOKENS', 'EMBEDDING_TOKENS', 'IMAGE_PROCESSING', 'SLIP_CHECK')) NOT VALID;
ALTER TABLE credit_ledger_entries
  ADD CONSTRAINT credit_ledger_kind_effect CHECK (
    (kind = 'TOPUP'        AND balance_delta > 0 AND held_delta = 0 AND topup_id IS NOT NULL) OR
    (kind = 'HOLD'         AND balance_delta = 0 AND held_delta > 0 AND hold_id IS NOT NULL) OR
    (kind = 'HOLD_RELEASE' AND balance_delta = 0 AND held_delta < 0 AND hold_id IS NOT NULL) OR
    (kind = 'CHARGE'       AND balance_delta < 0 AND held_delta = balance_delta AND hold_id IS NOT NULL AND usage_id IS NOT NULL) OR
    (kind = 'CORRECTION'   AND (balance_delta <> 0 OR held_delta <> 0) AND actor_user_id IS NOT NULL)
  ) NOT VALID;
ALTER TABLE service_entitlements
  ADD CONSTRAINT service_entitlements_service_valid CHECK (service IN ('SLIP_CHECK')) NOT VALID;

-- A confirmed/rejected top-up is final.
CREATE FUNCTION trg_topup_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state <> 'PENDING' THEN
    RAISE EXCEPTION 'top-up % is already %', OLD.id, OLD.state USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER credit_top_ups_final BEFORE UPDATE ON credit_top_ups FOR EACH ROW EXECUTE FUNCTION trg_topup_final();
CREATE TRIGGER credit_top_ups_immutable BEFORE UPDATE ON credit_top_ups
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'wallet_id', 'mode', 'amount_minor', 'idempotency_key');
CREATE TRIGGER credit_holds_immutable BEFORE UPDATE ON credit_holds
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'wallet_id', 'call_key', 'maximum_minor');
CREATE TRIGGER usage_charge_lines_immutable BEFORE UPDATE ON usage_charge_lines
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'usage_id', 'rate_id', 'category', 'reserved_units', 'unit_price_minor', 'units_per_price');

-- Platform billing reads across stores (FR-09.01 review queue, FR-09.07 summaries): only in a transaction
-- that sets app.platform_billing = 'on', which the API does after authorizing a Platform Owner.
CREATE POLICY platform_billing_read ON credit_top_ups FOR SELECT
  USING (current_setting('app.platform_billing', true) = 'on');
CREATE POLICY platform_billing_read ON credit_ledger_entries FOR SELECT
  USING (current_setting('app.platform_billing', true) = 'on');
CREATE POLICY platform_billing_read ON credit_wallets FOR SELECT
  USING (current_setting('app.platform_billing', true) = 'on');
CREATE POLICY platform_billing_read ON usage_records FOR SELECT
  USING (current_setting('app.platform_billing', true) = 'on');
