-- TASK 009 LINE OA state vocabularies (FR-01.06, SEC-11–13). NOT VALID: new rows only.
ALTER TABLE sales_channels
  ADD CONSTRAINT sales_channels_status_valid CHECK (status IN ('PENDING', 'ACTIVE', 'DISCONNECTED')) NOT VALID,
  ADD CONSTRAINT sales_channels_active_has_bot CHECK (status <> 'ACTIVE' OR (bot_user_id IS NOT NULL AND active_revision IS NOT NULL)) NOT VALID;
ALTER TABLE line_credentials
  ADD CONSTRAINT line_credentials_status_valid CHECK (status IN ('PENDING', 'ACTIVE', 'RETIRED')) NOT VALID;
ALTER TABLE webhook_events
  ADD CONSTRAINT webhook_events_status_valid CHECK (status IN ('PENDING', 'PROCESSED', 'IGNORED', 'FAILED')) NOT VALID;
ALTER TABLE messages
  ADD CONSTRAINT messages_direction_valid CHECK (direction IN ('INBOUND', 'OUTBOUND')) NOT VALID,
  ADD CONSTRAINT messages_sender_valid CHECK (sender_type IN ('CUSTOMER', 'AI', 'STAFF', 'SYSTEM')) NOT VALID;
-- Credentials: identity and ciphertext never change in place (replacement = new revision; rotation re-encrypts
-- with a new nonce/key_version and bumps encryption_revision).
CREATE TRIGGER line_credentials_immutable BEFORE UPDATE ON line_credentials
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'channel_id', 'kind', 'revision');
