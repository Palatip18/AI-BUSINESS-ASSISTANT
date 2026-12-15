-- CreateTable
CREATE TABLE "operation_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID,
    "operation_id" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "service" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason_code" TEXT,
    "correlation_id" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),
    "duration_ms" INTEGER,

    CONSTRAINT "operation_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_health_observations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "service" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "latency_ms" INTEGER,
    "reason_code" TEXT,
    "source" TEXT NOT NULL DEFAULT 'PROBE',

    CONSTRAINT "service_health_observations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "operation_records_merchant_id_started_at_idx" ON "operation_records"("merchant_id", "started_at");

-- CreateIndex
CREATE INDEX "operation_records_type_started_at_idx" ON "operation_records"("type", "started_at");

-- CreateIndex
CREATE INDEX "operation_records_service_started_at_idx" ON "operation_records"("service", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "operation_records_operation_id_attempt_key" ON "operation_records"("operation_id", "attempt");

-- CreateIndex
CREATE INDEX "service_health_observations_service_observed_at_idx" ON "service_health_observations"("service", "observed_at");

-- AddForeignKey
ALTER TABLE "operation_records" ADD CONSTRAINT "operation_records_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Vocabulary (FR-08.12): outcome categories; services observed on the Platform Dashboard (FR-08.10).
ALTER TABLE operation_records
  ADD CONSTRAINT operation_records_outcome_valid
    CHECK (outcome IN ('SUCCESS', 'FAILED', 'PENDING', 'POLICY_BLOCKED', 'HANDOFF', 'UNKNOWN')),
  ADD CONSTRAINT operation_records_service_valid
    CHECK (service IN ('FRONTEND', 'BACKEND', 'POSTGRES', 'OPENAI', 'LINE', 'R2', 'RAG', 'CREDIT_BILLING', 'SCHEDULER')),
  ADD CONSTRAINT operation_records_attempt_positive CHECK (attempt >= 1),
  ADD CONSTRAINT operation_records_duration_nonnegative CHECK (duration_ms IS NULL OR duration_ms >= 0),
  ADD CONSTRAINT operation_records_reason_code_format CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z0-9_]{1,64}$'),
  ADD CONSTRAINT operation_records_type_format CHECK (type ~ '^[A-Z0-9_]{1,64}$');
ALTER TABLE service_health_observations
  ADD CONSTRAINT service_health_status_valid CHECK (status IN ('OPERATIONAL', 'DEGRADED', 'DOWN')),
  ADD CONSTRAINT service_health_service_valid
    CHECK (service IN ('FRONTEND', 'BACKEND', 'POSTGRES', 'OPENAI', 'LINE', 'R2', 'RAG', 'CREDIT_BILLING', 'SCHEDULER')),
  ADD CONSTRAINT service_health_source_valid CHECK (source IN ('PROBE', 'FAULT_INJECTION')),
  ADD CONSTRAINT service_health_reason_code_format CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z0-9_]{1,64}$');

-- Row-level security (same pattern as audit_logs): store rows visible only to their store; platform rows
-- (merchant_id NULL) may be appended without store context; cross-store reads only with app.platform_ops.
ALTER TABLE operation_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE operation_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON operation_records
  USING (merchant_id = app_current_merchant_id()) WITH CHECK (merchant_id = app_current_merchant_id());
CREATE POLICY platform_append ON operation_records FOR INSERT
  WITH CHECK (merchant_id IS NULL AND app_current_merchant_id() IS NULL);
CREATE POLICY platform_ops_read ON operation_records FOR SELECT
  USING (current_setting('app.platform_ops', true) = 'on');
-- Retention (NFR-06): bounded deletion only in an explicit retention transaction run by operations.
CREATE POLICY ops_retention ON operation_records FOR DELETE
  USING (current_setting('app.ops_retention', true) = 'on');

-- Runtime: append and finalize records; no delete (retention runs as the schema owner).
GRANT SELECT, INSERT, UPDATE ON operation_records, service_health_observations TO aba_runtime;
