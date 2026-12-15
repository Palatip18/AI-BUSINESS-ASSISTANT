-- Owner decision (TASK 003 approval): revoked staff may rejoin their ORIGINAL store through a new
-- invitation; cross-store transfer stays outside Phase 1; membership history is preserved.
-- 1. One ACTIVE membership per account (revoked rows are kept as history).
DROP INDEX "merchant_members_user_id_key";
CREATE UNIQUE INDEX "merchant_members_user_id_key" ON "merchant_members"("user_id") WHERE (revoked_at IS NULL);

-- 2. Every membership row of an account (active or revoked) belongs to the same store.
CREATE FUNCTION trg_membership_single_store() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM merchant_members
             WHERE user_id = NEW.user_id AND merchant_id <> NEW.merchant_id AND id <> NEW.id) THEN
    RAISE EXCEPTION 'account already belongs to another store' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER merchant_members_single_store BEFORE INSERT OR UPDATE OF user_id, merchant_id ON merchant_members
  FOR EACH ROW EXECUTE FUNCTION trg_membership_single_store();

-- 3. A membership's store, account and role never change; revocation only sets revoked_at.
CREATE TRIGGER merchant_members_immutable BEFORE UPDATE ON merchant_members
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('merchant_id', 'user_id', 'role', 'created_at');
CREATE FUNCTION trg_revocation_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION '% row is already revoked', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER merchant_members_revocation_final BEFORE UPDATE OF revoked_at ON merchant_members
  FOR EACH ROW EXECUTE FUNCTION trg_revocation_final();
CREATE TRIGGER platform_roles_revocation_final BEFORE UPDATE OF revoked_at ON platform_roles
  FOR EACH ROW EXECUTE FUNCTION trg_revocation_final();
CREATE TRIGGER platform_roles_immutable BEFORE UPDATE ON platform_roles
  FOR EACH ROW EXECUTE FUNCTION trg_immutable_columns('user_id', 'role');
