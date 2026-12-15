-- Review fixes (TASK 008 security review M3/M5): metrics are append-only for the runtime role and operation ids
-- carry no client text (TYPE:uuid or TYPE:sha256-hex). Retention runs as the schema owner (ops:retention).
REVOKE UPDATE ON operation_records, service_health_observations FROM aba_runtime;
ALTER TABLE operation_records
  ADD CONSTRAINT operation_records_operation_id_format
    CHECK (operation_id ~ '^[A-Z0-9_]{1,64}:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64})$') NOT VALID;
-- The tenant policy must not allow rewriting outcomes from a store context either.
DROP POLICY tenant_isolation ON operation_records;
CREATE POLICY tenant_read ON operation_records FOR SELECT USING (merchant_id = app_current_merchant_id());
CREATE POLICY tenant_append ON operation_records FOR INSERT WITH CHECK (merchant_id = app_current_merchant_id());
