-- Owner decision (2026-12-14): remove the pre-baseline metrics table `operation_records`. It is not one of the
-- 52 Design Baseline 1.0.0 entities, has no dependent FK/view/trigger/function or code, and held only synthetic
-- dev/test telemetry (dev rows backed up to .internal/backups before this migration). Its replacement is
-- `operational_attempts`. Its own RLS policies are removed with it.
DROP TABLE operation_records;
