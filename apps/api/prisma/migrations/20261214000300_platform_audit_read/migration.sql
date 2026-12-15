-- Platform audit history (FR-01.08): platform entries (merchant_id IS NULL) become readable only in a
-- transaction that sets app.platform_audit = 'on'. The API sets it only after authorizing a Platform Owner
-- (PrismaService.withPlatformAuditRead). Store entries stay isolated by tenant_isolation.
CREATE POLICY platform_audit_read ON audit_logs FOR SELECT
  USING (merchant_id IS NULL AND current_setting('app.platform_audit', true) = 'on');
