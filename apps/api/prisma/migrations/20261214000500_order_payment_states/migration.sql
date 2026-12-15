-- TASK 007 state vocabularies derived from SRS §6 / FR-05 / FR-06 (NOT VALID: new rows only).
ALTER TABLE stock_reservations
  ADD CONSTRAINT stock_reservations_state_valid CHECK (state IN ('HELD', 'RELEASED', 'EXPIRED', 'SOLD')) NOT VALID,
  ADD CONSTRAINT stock_reservations_resolved CHECK ((state = 'HELD') = (resolved_at IS NULL)) NOT VALID;
ALTER TABLE payments
  ADD CONSTRAINT payments_status_valid CHECK (status IN ('PENDING_VERIFICATION', 'CONFIRMED', 'REJECTED')) NOT VALID;
ALTER TABLE payment_verifications
  ADD CONSTRAINT payment_verifications_source_valid CHECK (source IN ('OWNER_REVIEW', 'PROVIDER')) NOT VALID,
  ADD CONSTRAINT payment_verifications_outcome_valid CHECK (outcome IN ('CONFIRMED', 'REJECTED', 'UNCERTAIN')) NOT VALID;
ALTER TABLE shipping_records
  ADD CONSTRAINT shipping_records_status_valid CHECK (status IN ('PENDING', 'SHIPPED', 'COMPLETED')) NOT VALID,
  ADD CONSTRAINT shipping_records_completed_after_shipped CHECK (completed_at IS NULL OR shipped_at IS NOT NULL) NOT VALID;

-- A payment, verification and shipping record must belong to the same order's store (composite FKs
-- already guarantee the store); a verification's payment is immutable.
CREATE TRIGGER payment_verifications_immutable BEFORE UPDATE ON payment_verifications
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'payment_id', 'source', 'outcome', 'idempotency_key');
CREATE TRIGGER payments_immutable BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'order_id');
-- A confirmed payment is final (no edits of amount/reference/status after confirmation).
CREATE FUNCTION trg_payment_confirmed_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CONFIRMED' THEN
    RAISE EXCEPTION 'confirmed payment cannot change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payments_confirmed_final BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION trg_payment_confirmed_final();
GRANT EXECUTE ON FUNCTION trg_payment_confirmed_final() TO aba_runtime;
