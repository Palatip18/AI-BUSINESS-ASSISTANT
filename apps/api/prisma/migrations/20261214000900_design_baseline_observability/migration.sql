-- Design Baseline 1.0.0 (52 entities): additive observability storage exactly per Data Dictionary
-- "Dashboard & Observability · SRS 1a846a6". No existing table, column or business relationship changes.

-- 1. OperationalAttempt -------------------------------------------------------------------------------
CREATE TABLE operational_attempts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id     uuid REFERENCES merchants(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  scope           text NOT NULL,
  operation_id    uuid NOT NULL,
  attempt_no      integer NOT NULL,
  observation_no  integer NOT NULL DEFAULT 1,
  correlation_id  uuid NOT NULL DEFAULT gen_random_uuid(),
  service         text NOT NULL,
  operation_type  text NOT NULL,
  outcome         text NOT NULL,
  reason_code     text,
  observed_at     timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  duration_ms     bigint,
  evidence_stage  text NOT NULL DEFAULT 'NONE',
  CONSTRAINT operational_attempts_scope_valid CHECK ((scope = 'STORE') = (merchant_id IS NOT NULL) AND scope IN ('STORE', 'PLATFORM')),
  CONSTRAINT operational_attempts_attempt_no CHECK (attempt_no >= 0),
  CONSTRAINT operational_attempts_observation_no CHECK (observation_no >= 1),
  CONSTRAINT operational_attempts_service_valid CHECK (service IN
    ('FRONTEND', 'BACKEND', 'POSTGRESQL', 'OPENAI', 'LINE', 'R2', 'RAG', 'CREDIT_BILLING', 'SCHEDULER')),
  CONSTRAINT operational_attempts_type_format CHECK (operation_type ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT operational_attempts_outcome_valid CHECK (outcome IN
    ('SUCCESS', 'TERMINAL_FAILURE', 'QUEUED', 'RUNNING', 'POLICY_BLOCKED', 'HUMAN_HANDOFF', 'UNKNOWN')),
  CONSTRAINT operational_attempts_reason_format CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT operational_attempts_reason_required CHECK (outcome IN ('SUCCESS', 'QUEUED', 'RUNNING') OR reason_code IS NOT NULL),
  CONSTRAINT operational_attempts_policy_attempt CHECK ((attempt_no = 0) = (outcome = 'POLICY_BLOCKED')),
  CONSTRAINT operational_attempts_duration CHECK (duration_ms IS NULL OR duration_ms >= 0),
  CONSTRAINT operational_attempts_started CHECK (started_at IS NULL OR started_at <= observed_at),
  CONSTRAINT operational_attempts_stage_valid CHECK (evidence_stage IN
    ('NONE', 'INTERNAL_OPERATION', 'API_RESULT', 'PROVIDER_ACCEPTANCE', 'CUSTOMER_RESPONSE'))
);
CREATE UNIQUE INDEX operational_attempts_store_key ON operational_attempts
  (merchant_id, service, operation_type, operation_id, attempt_no, observation_no) WHERE merchant_id IS NOT NULL;
CREATE UNIQUE INDEX operational_attempts_platform_key ON operational_attempts
  (service, operation_type, operation_id, attempt_no, observation_no) WHERE merchant_id IS NULL;
CREATE INDEX operational_attempts_store_time_idx ON operational_attempts
  (merchant_id, service, operation_type, observed_at DESC) WHERE merchant_id IS NOT NULL;
CREATE INDEX operational_attempts_platform_time_idx ON operational_attempts (observed_at DESC, service, operation_type);
CREATE INDEX operational_attempts_correlation_idx ON operational_attempts (correlation_id);

ALTER TABLE operational_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON operational_attempts FOR SELECT USING (merchant_id = app_current_merchant_id());
CREATE POLICY tenant_append ON operational_attempts FOR INSERT WITH CHECK (merchant_id = app_current_merchant_id());
CREATE POLICY platform_append ON operational_attempts FOR INSERT
  WITH CHECK (merchant_id IS NULL AND app_current_merchant_id() IS NULL);
CREATE POLICY platform_ops_read ON operational_attempts FOR SELECT
  USING (current_setting('app.platform_ops', true) = 'on');
CREATE POLICY ops_retention ON operational_attempts FOR DELETE
  USING (current_setting('app.ops_retention', true) = 'on');
CREATE TRIGGER operational_attempts_append_only BEFORE UPDATE ON operational_attempts
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();
GRANT SELECT, INSERT ON operational_attempts TO aba_runtime;

-- 2. ServiceHealthObservation: extend the existing table to the approved shape -----------------------
ALTER TABLE service_health_observations
  ADD COLUMN correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN valid_until timestamptz,
  ADD COLUMN evidence_mode text NOT NULL DEFAULT 'LIVE',
  ADD COLUMN sample_key uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE service_health_observations
  DROP CONSTRAINT service_health_status_valid,
  DROP CONSTRAINT service_health_service_valid,
  DROP CONSTRAINT service_health_source_valid;
-- Existing rows: validity ends at observation time (never roll old evidence forward → reads as Unknown).
UPDATE service_health_observations SET valid_until = observed_at + interval '1 millisecond' WHERE valid_until IS NULL;
UPDATE service_health_observations SET evidence_mode = 'TEST' WHERE source = 'FAULT_INJECTION';
UPDATE service_health_observations SET service = 'POSTGRESQL' WHERE service = 'POSTGRES';
UPDATE service_health_observations SET source = 'INTERNAL_PROBE' WHERE source = 'PROBE';
ALTER TABLE service_health_observations ALTER COLUMN valid_until SET NOT NULL;
ALTER TABLE service_health_observations ALTER COLUMN source SET DEFAULT 'INTERNAL_PROBE';
ALTER TABLE service_health_observations
  ADD CONSTRAINT service_health_status_valid CHECK (status IN ('OPERATIONAL', 'DEGRADED', 'DOWN', 'UNKNOWN')),
  ADD CONSTRAINT service_health_service_valid CHECK (service IN
    ('FRONTEND', 'BACKEND', 'POSTGRESQL', 'OPENAI', 'LINE', 'R2', 'RAG', 'CREDIT_BILLING', 'SCHEDULER')),
  ADD CONSTRAINT service_health_source_valid CHECK (source IN
    ('PASSIVE', 'INTERNAL_PROBE', 'EXTERNAL_PROBE', 'HEARTBEAT', 'FAULT_INJECTION')),
  ADD CONSTRAINT service_health_mode_valid CHECK (evidence_mode IN ('LIVE', 'TEST')),
  ADD CONSTRAINT service_health_injection_is_test CHECK (source <> 'FAULT_INJECTION' OR evidence_mode = 'TEST'),
  ADD CONSTRAINT service_health_valid_window CHECK (valid_until > observed_at),
  ADD CONSTRAINT service_health_reason_required CHECK (status = 'OPERATIONAL' OR reason_code IS NOT NULL);
CREATE UNIQUE INDEX service_health_observations_sample_key ON service_health_observations (service, evidence_mode, sample_key);
CREATE INDEX service_health_observations_lookup_idx ON service_health_observations
  (service, evidence_mode, observed_at DESC, id DESC);
CREATE TRIGGER service_health_observations_append_only BEFORE UPDATE ON service_health_observations
  FOR EACH ROW EXECUTE FUNCTION trg_append_only();

-- 3. PlatformCostObservation (Platform Owner only) -------------------------------------------------------
CREATE TABLE platform_cost_observations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type        text NOT NULL,
  source_ref         text NOT NULL,
  category           text NOT NULL,
  granularity        text NOT NULL,
  period_start_at    timestamptz NOT NULL,
  period_end_at      timestamptz NOT NULL,
  observed_at        timestamptz NOT NULL DEFAULT now(),
  value_status       text NOT NULL,
  evidence_mode      text NOT NULL,
  amount_minor       bigint,
  currency           char(3),
  measured_units     numeric(24, 8),
  unit               text,
  evidence_revision  integer NOT NULL DEFAULT 1,
  CONSTRAINT platform_cost_source_type CHECK (source_type IN ('PROVIDER_BILLING_EXPORT', 'APPROVED_USAGE_ESTIMATE', 'UNAVAILABLE')),
  CONSTRAINT platform_cost_source_ref CHECK (source_ref ~ '^[A-Za-z0-9._:-]{1,120}$'),
  CONSTRAINT platform_cost_category CHECK (category IN ('AI', 'STORAGE', 'EXTERNAL_SERVICE')),
  CONSTRAINT platform_cost_granularity CHECK (granularity IN ('PERIOD', 'PER_USE')),
  CONSTRAINT platform_cost_period CHECK (period_end_at > period_start_at),
  CONSTRAINT platform_cost_value_status CHECK (value_status IN ('ACTUAL', 'ESTIMATED', 'UNKNOWN')),
  CONSTRAINT platform_cost_mode CHECK (evidence_mode IN ('LIVE', 'TEST')),
  CONSTRAINT platform_cost_amount_unknown CHECK ((amount_minor IS NULL) = (value_status = 'UNKNOWN')),
  CONSTRAINT platform_cost_amount_nonnegative CHECK (amount_minor IS NULL OR amount_minor >= 0),
  CONSTRAINT platform_cost_currency CHECK ((amount_minor IS NULL OR currency IS NOT NULL) AND (currency IS NULL OR currency ~ '^[A-Z]{3}$')),
  CONSTRAINT platform_cost_units CHECK (measured_units IS NULL OR (measured_units >= 0 AND unit IS NOT NULL)),
  CONSTRAINT platform_cost_revision CHECK (evidence_revision > 0)
);
CREATE UNIQUE INDEX platform_cost_observations_evidence_key ON platform_cost_observations
  (evidence_mode, source_type, source_ref, category, granularity, evidence_revision);
CREATE INDEX platform_cost_observations_lookup_idx ON platform_cost_observations
  (evidence_mode, category, period_start_at DESC, currency);
-- Readable only in a transaction the API opens after authorizing a Platform Owner.
ALTER TABLE platform_cost_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_cost_observations FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_owner_costs ON platform_cost_observations
  USING (current_setting('app.platform_costs', true) = 'on')
  WITH CHECK (current_setting('app.platform_costs', true) = 'on');
GRANT SELECT, INSERT ON platform_cost_observations TO aba_runtime;
