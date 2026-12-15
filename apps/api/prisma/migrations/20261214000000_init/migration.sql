-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "btree_gist";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "citext";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateTable
CREATE TABLE "user_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" CITEXT NOT NULL,
    "password_hash" TEXT,
    "session_version" BIGINT NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_identities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "linked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "platform_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_invites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "inviter_id" UUID NOT NULL,
    "accepted_user_id" UUID,
    "email" CITEXT NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "platform_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Bangkok',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_members" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchant_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_invites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "inviter_id" UUID NOT NULL,
    "accepted_member_id" UUID,
    "email" CITEXT NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "merchant_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "ai_enabled" BOOLEAN NOT NULL DEFAULT false,
    "hold_minutes" INTEGER NOT NULL DEFAULT 30,
    "sales_policy" TEXT,
    "payment_policy" TEXT,
    "shipping_policy" TEXT,
    "shipping_fee_minor" BIGINT,
    "free_shipping_min_subtotal_minor" BIGINT,
    "bank_instruction" TEXT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchant_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_channels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'LINE_OA',
    "webhook_binding" UUID NOT NULL,
    "bot_user_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "verified_at" TIMESTAMPTZ(6),
    "activated_at" TIMESTAMPTZ(6),
    "disconnected_at" TIMESTAMPTZ(6),
    "config_revision" INTEGER NOT NULL DEFAULT 1,
    "active_revision" INTEGER,
    "candidate_verified_at" TIMESTAMPTZ(6),

    CONSTRAINT "sales_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "line_credentials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "nonce" BYTEA NOT NULL,
    "auth_tag" BYTEA NOT NULL,
    "key_version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "verified_at" TIMESTAMPTZ(6),
    "retired_at" TIMESTAMPTZ(6),
    "encryption_revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "line_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "processed_at" TIMESTAMPTZ(6),
    "verified_config_revision" INTEGER NOT NULL,
    "lease_until" TIMESTAMPTZ(6),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "display_name" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_identities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "provider_user_id" TEXT NOT NULL,
    "linked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "takeover" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "webhook_event_id" UUID,
    "order_id" UUID,
    "human_sender_id" UUID,
    "direction" TEXT NOT NULL,
    "sender_type" TEXT NOT NULL,
    "body" TEXT,
    "kind" TEXT NOT NULL,
    "delivery_status" TEXT NOT NULL,
    "provider_message_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "sales_unit" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_variants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '{}',
    "price_minor" BIGINT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "unsold_qty" INTEGER NOT NULL DEFAULT 0,
    "reserved_qty" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "inventory_id" UUID NOT NULL,
    "order_item_id" UUID,
    "actor_member_id" UUID,
    "kind" TEXT NOT NULL,
    "unsold_delta" INTEGER NOT NULL,
    "reserved_delta" INTEGER NOT NULL,
    "effect_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "conversation_id" UUID,
    "created_by_member_id" UUID,
    "number" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "shipping_minor" BIGINT,
    "total_minor" BIGINT NOT NULL DEFAULT 0,
    "recipient_name" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "sku_snapshot" TEXT NOT NULL,
    "name_snapshot" TEXT NOT NULL,
    "sales_unit_snapshot" TEXT NOT NULL,
    "unit_price_minor" BIGINT NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_confirmations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "webhook_event_id" UUID,
    "actor_member_id" UUID,
    "order_version" INTEGER NOT NULL,
    "summary_hash" BYTEA NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_reservations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "inventory_id" UUID NOT NULL,
    "confirmation_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'HELD',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "actor_member_id" UUID,
    "type" TEXT NOT NULL,
    "old_state" TEXT,
    "new_state" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "message_id" UUID,
    "uploader_member_id" UUID,
    "object_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" BYTEA,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(6),
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "evidence_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "evidence_id" UUID,
    "reviewer_member_id" UUID,
    "amount_minor" BIGINT,
    "reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "confirmed_at" TIMESTAMPTZ(6),
    "review_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_verifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "usage_id" UUID,
    "source" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "provider_reference" TEXT,
    "visible_amount_minor" BIGINT,
    "visible_transfer_at" TIMESTAMPTZ(6),
    "visible_reference" TEXT,
    "uncertainty" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "updated_by_member_id" UUID,
    "carrier" TEXT,
    "tracking_code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "shipped_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "shipping_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "created_by_member_id" UUID NOT NULL,
    "source_key" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "object_key" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "document_id" UUID,
    "approved_by_member_id" UUID,
    "family_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "index_status" TEXT NOT NULL DEFAULT 'PENDING',
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "effective_from" TIMESTAMPTZ(6),
    "effective_to" TIMESTAMPTZ(6),
    "approved_at" TIMESTAMPTZ(6),
    "archived_at" TIMESTAMPTZ(6),
    "published_index_generation" INTEGER,

    CONSTRAINT "knowledge_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" vector,
    "embedding_model" TEXT NOT NULL,
    "embedding_dimensions" INTEGER NOT NULL,
    "content_hash" BYTEA NOT NULL,
    "indexed_at" TIMESTAMPTZ(6),
    "index_generation" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "conversation_id" UUID,
    "trigger_message_id" UUID,
    "report_id" UUID,
    "status" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "intent" TEXT,
    "outcome" TEXT,
    "error_code" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "ai_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_run_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "chunk_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "similarity" DOUBLE PRECISION,
    "knowledge_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_run_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tool_traces" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "tool_name" TEXT NOT NULL,
    "result_refs" JSONB NOT NULL DEFAULT '{}',
    "outcome" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tool_traces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_cases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "conversation_id" UUID,
    "order_id" UUID,
    "trigger_event_id" UUID,
    "assigned_member_id" UUID,
    "category" TEXT NOT NULL,
    "dedup_key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "customer_reported" TEXT,
    "verified_summary" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_case_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "actor_member_id" UUID,
    "ai_run_id" UUID,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_case_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_wallets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "balance_minor" BIGINT NOT NULL DEFAULT 0,
    "held_minor" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_top_ups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "evidence_id" UUID,
    "requested_by_member_id" UUID NOT NULL,
    "reviewed_by_role_id" UUID,
    "mode" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "external_ref" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_top_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "published_by_role_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "units_per_price" BIGINT NOT NULL,
    "price_minor" BIGINT NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),

    CONSTRAINT "service_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_entitlements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "updated_by_member_id" UUID,
    "service" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_holds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "call_key" TEXT NOT NULL,
    "maximum_minor" BIGINT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'HELD',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),
    "lease_until" TIMESTAMPTZ(6),

    CONSTRAINT "credit_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "hold_id" UUID NOT NULL,
    "run_id" UUID,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "provider_call_id" TEXT,
    "status" TEXT NOT NULL,
    "charge_minor" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(6),

    CONSTRAINT "usage_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_charge_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "usage_id" UUID NOT NULL,
    "rate_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "reserved_units" BIGINT NOT NULL DEFAULT 0,
    "billable_units" BIGINT NOT NULL DEFAULT 0,
    "unit_price_minor" BIGINT NOT NULL,
    "units_per_price" BIGINT NOT NULL,
    "charge_minor" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "usage_charge_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_ledger_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "topup_id" UUID,
    "hold_id" UUID,
    "usage_id" UUID,
    "actor_user_id" UUID,
    "kind" TEXT NOT NULL,
    "balance_delta" BIGINT NOT NULL,
    "held_delta" BIGINT NOT NULL,
    "effect_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "updated_by_member_id" UUID,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "delivery_enabled" BOOLEAN NOT NULL DEFAULT false,
    "local_time" TIME(6) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Bangkok',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "max_sends_per_run" INTEGER NOT NULL,

    CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_recipients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "line_user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "consented_at" TIMESTAMPTZ(6),
    "verified_at" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    "display_label" TEXT,
    "link_nonce_hash" BYTEA,
    "link_expires_at" TIMESTAMPTZ(6),
    "link_used_at" TIMESTAMPTZ(6),
    "verified_channel_revision" INTEGER,

    CONSTRAINT "report_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "slot_key" TEXT NOT NULL,
    "timezone_snapshot" TEXT NOT NULL,
    "window_start_at" TIMESTAMPTZ(6) NOT NULL,
    "cutoff_at" TIMESTAMPTZ(6) NOT NULL,
    "metrics" JSONB NOT NULL DEFAULT '{}',
    "fulfillment_snapshot" JSONB NOT NULL DEFAULT '{}',
    "narrative" TEXT,
    "narrative_status" TEXT NOT NULL DEFAULT 'PENDING',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(6),

    CONSTRAINT "store_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "retry_key" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error_code" TEXT,
    "provider_request_id" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "observed_channel_revision" INTEGER,
    "claim_until" TIMESTAMPTZ(6),

    CONSTRAINT "report_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merchant_id" UUID,
    "actor_user_id" UUID,
    "actor_scope" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" UUID,
    "outcome" TEXT NOT NULL,
    "request_id" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_accounts_email_key" ON "user_accounts"("email");

-- CreateIndex
CREATE INDEX "provider_identities_user_id_idx" ON "provider_identities"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "provider_identities_issuer_subject_key" ON "provider_identities"("issuer", "subject");

-- CreateIndex
CREATE INDEX "platform_roles_user_id_idx" ON "platform_roles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_roles_user_id_key" ON "platform_roles"("user_id") WHERE (revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "platform_roles_role_key" ON "platform_roles"("role") WHERE (role = 'PLATFORM_OWNER' AND revoked_at IS NULL);

-- CreateIndex
CREATE INDEX "platform_invites_inviter_id_idx" ON "platform_invites"("inviter_id");

-- CreateIndex
CREATE INDEX "platform_invites_accepted_user_id_idx" ON "platform_invites"("accepted_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invites_token_hash_key" ON "platform_invites"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "merchants_owner_id_key" ON "merchants"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchants_slug_key" ON "merchants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_members_user_id_key" ON "merchant_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_members_merchant_id_key" ON "merchant_members"("merchant_id") WHERE (role = 'OWNER' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "merchant_members_merchant_id_id_key" ON "merchant_members"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "merchant_invites_merchant_id_idx" ON "merchant_invites"("merchant_id");

-- CreateIndex
CREATE INDEX "merchant_invites_merchant_id_inviter_id_idx" ON "merchant_invites"("merchant_id", "inviter_id");

-- CreateIndex
CREATE INDEX "merchant_invites_merchant_id_accepted_member_id_idx" ON "merchant_invites"("merchant_id", "accepted_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_invites_token_hash_key" ON "merchant_invites"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_settings_merchant_id_key" ON "merchant_settings"("merchant_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_channels_webhook_binding_key" ON "sales_channels"("webhook_binding");

-- CreateIndex
CREATE UNIQUE INDEX "sales_channels_merchant_id_key" ON "sales_channels"("merchant_id") WHERE (status = 'ACTIVE');

-- CreateIndex
CREATE UNIQUE INDEX "sales_channels_bot_user_id_key" ON "sales_channels"("bot_user_id") WHERE (status = 'ACTIVE');

-- CreateIndex
CREATE UNIQUE INDEX "sales_channels_merchant_id_id_key" ON "sales_channels"("merchant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "line_credentials_key_version_nonce_key" ON "line_credentials"("key_version", "nonce");

-- CreateIndex
CREATE UNIQUE INDEX "line_credentials_merchant_id_channel_id_kind_revision_key" ON "line_credentials"("merchant_id", "channel_id", "kind", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "line_credentials_channel_id_kind_key" ON "line_credentials"("channel_id", "kind") WHERE (status = 'ACTIVE');

-- CreateIndex
CREATE INDEX "webhook_events_merchant_id_status_received_at_idx" ON "webhook_events"("merchant_id", "status", "received_at");

-- CreateIndex
CREATE INDEX "webhook_events_merchant_id_channel_id_idx" ON "webhook_events"("merchant_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_merchant_id_provider_event_id_key" ON "webhook_events"("merchant_id", "provider_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_merchant_id_id_key" ON "webhook_events"("merchant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_merchant_id_id_key" ON "customers"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "customer_identities_merchant_id_customer_id_idx" ON "customer_identities"("merchant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_identities_merchant_id_channel_id_provider_user_id_key" ON "customer_identities"("merchant_id", "channel_id", "provider_user_id");

-- CreateIndex
CREATE INDEX "conversations_merchant_id_updated_at_idx" ON "conversations"("merchant_id", "updated_at");

-- CreateIndex
CREATE INDEX "conversations_merchant_id_customer_id_idx" ON "conversations"("merchant_id", "customer_id");

-- CreateIndex
CREATE INDEX "conversations_merchant_id_channel_id_idx" ON "conversations"("merchant_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_merchant_id_id_customer_id_key" ON "conversations"("merchant_id", "id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_merchant_id_id_key" ON "conversations"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "messages_merchant_id_conversation_id_created_at_idx" ON "messages"("merchant_id", "conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_merchant_id_webhook_event_id_idx" ON "messages"("merchant_id", "webhook_event_id");

-- CreateIndex
CREATE INDEX "messages_merchant_id_order_id_idx" ON "messages"("merchant_id", "order_id");

-- CreateIndex
CREATE INDEX "messages_merchant_id_human_sender_id_idx" ON "messages"("merchant_id", "human_sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_merchant_id_conversation_id_provider_message_id_key" ON "messages"("merchant_id", "conversation_id", "provider_message_id") WHERE (provider_message_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "messages_merchant_id_id_key" ON "messages"("merchant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "products_merchant_id_id_key" ON "products"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "product_variants_merchant_id_product_id_idx" ON "product_variants"("merchant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_merchant_id_sku_key" ON "product_variants"("merchant_id", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_product_id_key" ON "product_variants"("product_id") WHERE (is_default);

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_merchant_id_id_key" ON "product_variants"("merchant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventories_merchant_id_variant_id_key" ON "inventories"("merchant_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventories_merchant_id_id_key" ON "inventories"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "stock_movements_merchant_id_inventory_id_idx" ON "stock_movements"("merchant_id", "inventory_id");

-- CreateIndex
CREATE INDEX "stock_movements_merchant_id_order_item_id_idx" ON "stock_movements"("merchant_id", "order_item_id");

-- CreateIndex
CREATE INDEX "stock_movements_merchant_id_actor_member_id_idx" ON "stock_movements"("merchant_id", "actor_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_merchant_id_effect_key_key" ON "stock_movements"("merchant_id", "effect_key");

-- CreateIndex
CREATE INDEX "orders_merchant_id_state_created_at_idx" ON "orders"("merchant_id", "state", "created_at");

-- CreateIndex
CREATE INDEX "orders_merchant_id_customer_id_created_at_idx" ON "orders"("merchant_id", "customer_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_merchant_id_conversation_id_customer_id_idx" ON "orders"("merchant_id", "conversation_id", "customer_id");

-- CreateIndex
CREATE INDEX "orders_merchant_id_created_by_member_id_idx" ON "orders"("merchant_id", "created_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_merchant_id_number_key" ON "orders"("merchant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "orders_merchant_id_id_customer_id_key" ON "orders"("merchant_id", "id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_merchant_id_id_key" ON "orders"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "order_items_merchant_id_order_id_idx" ON "order_items"("merchant_id", "order_id");

-- CreateIndex
CREATE INDEX "order_items_merchant_id_variant_id_idx" ON "order_items"("merchant_id", "variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_merchant_id_id_key" ON "order_items"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "order_confirmations_merchant_id_webhook_event_id_idx" ON "order_confirmations"("merchant_id", "webhook_event_id");

-- CreateIndex
CREATE INDEX "order_confirmations_merchant_id_actor_member_id_idx" ON "order_confirmations"("merchant_id", "actor_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_merchant_id_order_id_order_version_key" ON "order_confirmations"("merchant_id", "order_id", "order_version");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_merchant_id_idempotency_key_key" ON "order_confirmations"("merchant_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_webhook_event_id_key" ON "order_confirmations"("webhook_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_merchant_id_id_key" ON "order_confirmations"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "stock_reservations_merchant_id_expires_at_idx" ON "stock_reservations"("merchant_id", "expires_at") WHERE (state = 'HELD');

-- CreateIndex
CREATE INDEX "stock_reservations_merchant_id_order_item_id_idx" ON "stock_reservations"("merchant_id", "order_item_id");

-- CreateIndex
CREATE INDEX "stock_reservations_merchant_id_inventory_id_idx" ON "stock_reservations"("merchant_id", "inventory_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_reservations_merchant_id_confirmation_id_order_item_i_key" ON "stock_reservations"("merchant_id", "confirmation_id", "order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_reservations_order_item_id_key" ON "stock_reservations"("order_item_id") WHERE (state = 'HELD');

-- CreateIndex
CREATE INDEX "order_events_merchant_id_order_id_created_at_idx" ON "order_events"("merchant_id", "order_id", "created_at");

-- CreateIndex
CREATE INDEX "order_events_merchant_id_actor_member_id_idx" ON "order_events"("merchant_id", "actor_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_events_merchant_id_idempotency_key_key" ON "order_events"("merchant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "evidence_files_merchant_id_message_id_idx" ON "evidence_files"("merchant_id", "message_id");

-- CreateIndex
CREATE INDEX "evidence_files_merchant_id_uploader_member_id_idx" ON "evidence_files"("merchant_id", "uploader_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_files_object_key_key" ON "evidence_files"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_files_merchant_id_id_key" ON "evidence_files"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "payments_merchant_id_status_created_at_idx" ON "payments"("merchant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "payments_merchant_id_order_id_idx" ON "payments"("merchant_id", "order_id");

-- CreateIndex
CREATE INDEX "payments_merchant_id_evidence_id_idx" ON "payments"("merchant_id", "evidence_id");

-- CreateIndex
CREATE INDEX "payments_merchant_id_reviewer_member_id_idx" ON "payments"("merchant_id", "reviewer_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_order_id_key" ON "payments"("order_id") WHERE (status = 'CONFIRMED');

-- CreateIndex
CREATE UNIQUE INDEX "payments_merchant_id_reference_key" ON "payments"("merchant_id", "reference") WHERE (status = 'CONFIRMED');

-- CreateIndex
CREATE UNIQUE INDEX "payments_merchant_id_id_key" ON "payments"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "payment_verifications_merchant_id_payment_id_idx" ON "payment_verifications"("merchant_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_verifications_merchant_id_usage_id_idx" ON "payment_verifications"("merchant_id", "usage_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_verifications_merchant_id_idempotency_key_key" ON "payment_verifications"("merchant_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_verifications_source_provider_reference_key" ON "payment_verifications"("source", "provider_reference") WHERE (provider_reference IS NOT NULL);

-- CreateIndex
CREATE INDEX "shipping_records_merchant_id_updated_by_member_id_idx" ON "shipping_records"("merchant_id", "updated_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipping_records_merchant_id_order_id_key" ON "shipping_records"("merchant_id", "order_id");

-- CreateIndex
CREATE INDEX "knowledge_documents_merchant_id_created_by_member_id_idx" ON "knowledge_documents"("merchant_id", "created_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_merchant_id_source_key_version_key" ON "knowledge_documents"("merchant_id", "source_key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_object_key_key" ON "knowledge_documents"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_merchant_id_id_key" ON "knowledge_documents"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "knowledge_items_merchant_id_document_id_idx" ON "knowledge_items"("merchant_id", "document_id");

-- CreateIndex
CREATE INDEX "knowledge_items_merchant_id_approved_by_member_id_idx" ON "knowledge_items"("merchant_id", "approved_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_items_merchant_id_family_id_version_key" ON "knowledge_items"("merchant_id", "family_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_items_merchant_id_family_id_key" ON "knowledge_items"("merchant_id", "family_id") WHERE (is_current);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_items_merchant_id_id_key" ON "knowledge_items"("merchant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_merchant_id_item_id_embedding_model_index__key" ON "knowledge_chunks"("merchant_id", "item_id", "embedding_model", "index_generation", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_merchant_id_id_key" ON "knowledge_chunks"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "ai_runs_merchant_id_started_at_idx" ON "ai_runs"("merchant_id", "started_at");

-- CreateIndex
CREATE INDEX "ai_runs_merchant_id_conversation_id_idx" ON "ai_runs"("merchant_id", "conversation_id");

-- CreateIndex
CREATE INDEX "ai_runs_merchant_id_trigger_message_id_idx" ON "ai_runs"("merchant_id", "trigger_message_id");

-- CreateIndex
CREATE INDEX "ai_runs_merchant_id_report_id_idx" ON "ai_runs"("merchant_id", "report_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_runs_merchant_id_id_key" ON "ai_runs"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "ai_run_sources_merchant_id_chunk_id_idx" ON "ai_run_sources"("merchant_id", "chunk_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_run_sources_merchant_id_run_id_rank_key" ON "ai_run_sources"("merchant_id", "run_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "ai_tool_traces_merchant_id_run_id_sequence_key" ON "ai_tool_traces"("merchant_id", "run_id", "sequence");

-- CreateIndex
CREATE INDEX "support_cases_merchant_id_status_created_at_idx" ON "support_cases"("merchant_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "support_cases_merchant_id_customer_id_idx" ON "support_cases"("merchant_id", "customer_id");

-- CreateIndex
CREATE INDEX "support_cases_merchant_id_conversation_id_customer_id_idx" ON "support_cases"("merchant_id", "conversation_id", "customer_id");

-- CreateIndex
CREATE INDEX "support_cases_merchant_id_order_id_customer_id_idx" ON "support_cases"("merchant_id", "order_id", "customer_id");

-- CreateIndex
CREATE INDEX "support_cases_merchant_id_trigger_event_id_idx" ON "support_cases"("merchant_id", "trigger_event_id");

-- CreateIndex
CREATE INDEX "support_cases_merchant_id_assigned_member_id_idx" ON "support_cases"("merchant_id", "assigned_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "support_cases_merchant_id_dedup_key_key" ON "support_cases"("merchant_id", "dedup_key") WHERE (status NOT IN ('RESOLVED', 'CLOSED'));

-- CreateIndex
CREATE UNIQUE INDEX "support_cases_merchant_id_id_key" ON "support_cases"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "support_case_events_merchant_id_case_id_created_at_idx" ON "support_case_events"("merchant_id", "case_id", "created_at");

-- CreateIndex
CREATE INDEX "support_case_events_merchant_id_actor_member_id_idx" ON "support_case_events"("merchant_id", "actor_member_id");

-- CreateIndex
CREATE INDEX "support_case_events_merchant_id_ai_run_id_idx" ON "support_case_events"("merchant_id", "ai_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_wallets_merchant_id_key" ON "credit_wallets"("merchant_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_wallets_merchant_id_id_key" ON "credit_wallets"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "credit_top_ups_reviewed_by_role_id_idx" ON "credit_top_ups"("reviewed_by_role_id");

-- CreateIndex
CREATE INDEX "credit_top_ups_merchant_id_wallet_id_idx" ON "credit_top_ups"("merchant_id", "wallet_id");

-- CreateIndex
CREATE INDEX "credit_top_ups_merchant_id_evidence_id_idx" ON "credit_top_ups"("merchant_id", "evidence_id");

-- CreateIndex
CREATE INDEX "credit_top_ups_merchant_id_requested_by_member_id_idx" ON "credit_top_ups"("merchant_id", "requested_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_top_ups_merchant_id_idempotency_key_key" ON "credit_top_ups"("merchant_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "credit_top_ups_external_ref_key" ON "credit_top_ups"("external_ref") WHERE (external_ref IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "credit_top_ups_merchant_id_id_key" ON "credit_top_ups"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "service_rates_published_by_role_id_idx" ON "service_rates"("published_by_role_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_rates_provider_model_category_version_key" ON "service_rates"("provider", "model", "category", "version");

-- CreateIndex
CREATE INDEX "service_entitlements_merchant_id_updated_by_member_id_idx" ON "service_entitlements"("merchant_id", "updated_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_entitlements_merchant_id_service_key" ON "service_entitlements"("merchant_id", "service");

-- CreateIndex
CREATE INDEX "credit_holds_merchant_id_expires_at_idx" ON "credit_holds"("merchant_id", "expires_at") WHERE (state = 'HELD');

-- CreateIndex
CREATE INDEX "credit_holds_merchant_id_wallet_id_idx" ON "credit_holds"("merchant_id", "wallet_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_holds_merchant_id_call_key_key" ON "credit_holds"("merchant_id", "call_key");

-- CreateIndex
CREATE UNIQUE INDEX "credit_holds_merchant_id_id_key" ON "credit_holds"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "usage_records_merchant_id_run_id_idx" ON "usage_records"("merchant_id", "run_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_records_merchant_id_hold_id_key" ON "usage_records"("merchant_id", "hold_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_records_provider_model_provider_call_id_key" ON "usage_records"("provider", "model", "provider_call_id") WHERE (provider_call_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "usage_records_merchant_id_id_key" ON "usage_records"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "usage_charge_lines_rate_id_idx" ON "usage_charge_lines"("rate_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_charge_lines_merchant_id_usage_id_category_key" ON "usage_charge_lines"("merchant_id", "usage_id", "category");

-- CreateIndex
CREATE INDEX "credit_ledger_entries_merchant_id_created_at_idx" ON "credit_ledger_entries"("merchant_id", "created_at");

-- CreateIndex
CREATE INDEX "credit_ledger_entries_actor_user_id_idx" ON "credit_ledger_entries"("actor_user_id");

-- CreateIndex
CREATE INDEX "credit_ledger_entries_merchant_id_wallet_id_idx" ON "credit_ledger_entries"("merchant_id", "wallet_id");

-- CreateIndex
CREATE INDEX "credit_ledger_entries_merchant_id_topup_id_idx" ON "credit_ledger_entries"("merchant_id", "topup_id");

-- CreateIndex
CREATE INDEX "credit_ledger_entries_merchant_id_hold_id_idx" ON "credit_ledger_entries"("merchant_id", "hold_id");

-- CreateIndex
CREATE INDEX "credit_ledger_entries_merchant_id_usage_id_idx" ON "credit_ledger_entries"("merchant_id", "usage_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_ledger_entries_merchant_id_effect_key_key" ON "credit_ledger_entries"("merchant_id", "effect_key");

-- CreateIndex
CREATE INDEX "report_schedules_enabled_local_time_idx" ON "report_schedules"("enabled", "local_time");

-- CreateIndex
CREATE INDEX "report_schedules_merchant_id_updated_by_member_id_idx" ON "report_schedules"("merchant_id", "updated_by_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_schedules_merchant_id_key" ON "report_schedules"("merchant_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_schedules_merchant_id_id_key" ON "report_schedules"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "report_recipients_merchant_id_schedule_id_idx" ON "report_recipients"("merchant_id", "schedule_id");

-- CreateIndex
CREATE INDEX "report_recipients_merchant_id_member_id_idx" ON "report_recipients"("merchant_id", "member_id");

-- CreateIndex
CREATE INDEX "report_recipients_merchant_id_channel_id_idx" ON "report_recipients"("merchant_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_recipients_merchant_id_schedule_id_channel_id_line_u_key" ON "report_recipients"("merchant_id", "schedule_id", "channel_id", "line_user_id") WHERE (disabled_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "report_recipients_merchant_id_id_key" ON "report_recipients"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "store_reports_merchant_id_created_at_idx" ON "store_reports"("merchant_id", "created_at");

-- CreateIndex
CREATE INDEX "store_reports_merchant_id_schedule_id_idx" ON "store_reports"("merchant_id", "schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_reports_merchant_id_business_date_slot_key_key" ON "store_reports"("merchant_id", "business_date", "slot_key");

-- CreateIndex
CREATE UNIQUE INDEX "store_reports_merchant_id_id_key" ON "store_reports"("merchant_id", "id");

-- CreateIndex
CREATE INDEX "report_deliveries_merchant_id_state_idx" ON "report_deliveries"("merchant_id", "state");

-- CreateIndex
CREATE INDEX "report_deliveries_merchant_id_recipient_id_idx" ON "report_deliveries"("merchant_id", "recipient_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_deliveries_merchant_id_report_id_recipient_id_key" ON "report_deliveries"("merchant_id", "report_id", "recipient_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_deliveries_retry_key_key" ON "report_deliveries"("retry_key");

-- CreateIndex
CREATE INDEX "audit_logs_merchant_id_created_at_idx" ON "audit_logs"("merchant_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at");

-- AddForeignKey
ALTER TABLE "provider_identities" ADD CONSTRAINT "provider_identities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_roles" ADD CONSTRAINT "platform_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_invites" ADD CONSTRAINT "platform_invites_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_invites" ADD CONSTRAINT "platform_invites_accepted_user_id_fkey" FOREIGN KEY ("accepted_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchant_members" ADD CONSTRAINT "merchant_members_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchant_members" ADD CONSTRAINT "merchant_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchant_invites" ADD CONSTRAINT "merchant_invites_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchant_invites" ADD CONSTRAINT "merchant_invites_merchant_id_inviter_id_fkey" FOREIGN KEY ("merchant_id", "inviter_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchant_invites" ADD CONSTRAINT "merchant_invites_merchant_id_accepted_member_id_fkey" FOREIGN KEY ("merchant_id", "accepted_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "merchant_settings" ADD CONSTRAINT "merchant_settings_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_channels" ADD CONSTRAINT "sales_channels_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "line_credentials" ADD CONSTRAINT "line_credentials_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "line_credentials" ADD CONSTRAINT "line_credentials_merchant_id_channel_id_fkey" FOREIGN KEY ("merchant_id", "channel_id") REFERENCES "sales_channels"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_merchant_id_channel_id_fkey" FOREIGN KEY ("merchant_id", "channel_id") REFERENCES "sales_channels"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_merchant_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "customer_id") REFERENCES "customers"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_identities" ADD CONSTRAINT "customer_identities_merchant_id_channel_id_fkey" FOREIGN KEY ("merchant_id", "channel_id") REFERENCES "sales_channels"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_merchant_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "customer_id") REFERENCES "customers"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_merchant_id_channel_id_fkey" FOREIGN KEY ("merchant_id", "channel_id") REFERENCES "sales_channels"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_merchant_id_conversation_id_fkey" FOREIGN KEY ("merchant_id", "conversation_id") REFERENCES "conversations"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_merchant_id_webhook_event_id_fkey" FOREIGN KEY ("merchant_id", "webhook_event_id") REFERENCES "webhook_events"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_merchant_id_order_id_fkey" FOREIGN KEY ("merchant_id", "order_id") REFERENCES "orders"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_merchant_id_human_sender_id_fkey" FOREIGN KEY ("merchant_id", "human_sender_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_merchant_id_product_id_fkey" FOREIGN KEY ("merchant_id", "product_id") REFERENCES "products"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_merchant_id_variant_id_fkey" FOREIGN KEY ("merchant_id", "variant_id") REFERENCES "product_variants"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_merchant_id_inventory_id_fkey" FOREIGN KEY ("merchant_id", "inventory_id") REFERENCES "inventories"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_merchant_id_order_item_id_fkey" FOREIGN KEY ("merchant_id", "order_item_id") REFERENCES "order_items"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_merchant_id_actor_member_id_fkey" FOREIGN KEY ("merchant_id", "actor_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "customer_id") REFERENCES "customers"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_conversation_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "conversation_id", "customer_id") REFERENCES "conversations"("merchant_id", "id", "customer_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_created_by_member_id_fkey" FOREIGN KEY ("merchant_id", "created_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_merchant_id_order_id_fkey" FOREIGN KEY ("merchant_id", "order_id") REFERENCES "orders"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_merchant_id_variant_id_fkey" FOREIGN KEY ("merchant_id", "variant_id") REFERENCES "product_variants"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_merchant_id_order_id_fkey" FOREIGN KEY ("merchant_id", "order_id") REFERENCES "orders"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_merchant_id_webhook_event_id_fkey" FOREIGN KEY ("merchant_id", "webhook_event_id") REFERENCES "webhook_events"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_merchant_id_actor_member_id_fkey" FOREIGN KEY ("merchant_id", "actor_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_merchant_id_order_item_id_fkey" FOREIGN KEY ("merchant_id", "order_item_id") REFERENCES "order_items"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_merchant_id_inventory_id_fkey" FOREIGN KEY ("merchant_id", "inventory_id") REFERENCES "inventories"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_merchant_id_confirmation_id_fkey" FOREIGN KEY ("merchant_id", "confirmation_id") REFERENCES "order_confirmations"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_merchant_id_order_id_fkey" FOREIGN KEY ("merchant_id", "order_id") REFERENCES "orders"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_merchant_id_actor_member_id_fkey" FOREIGN KEY ("merchant_id", "actor_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "evidence_files" ADD CONSTRAINT "evidence_files_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "evidence_files" ADD CONSTRAINT "evidence_files_merchant_id_message_id_fkey" FOREIGN KEY ("merchant_id", "message_id") REFERENCES "messages"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "evidence_files" ADD CONSTRAINT "evidence_files_merchant_id_uploader_member_id_fkey" FOREIGN KEY ("merchant_id", "uploader_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_merchant_id_order_id_fkey" FOREIGN KEY ("merchant_id", "order_id") REFERENCES "orders"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_merchant_id_evidence_id_fkey" FOREIGN KEY ("merchant_id", "evidence_id") REFERENCES "evidence_files"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_merchant_id_reviewer_member_id_fkey" FOREIGN KEY ("merchant_id", "reviewer_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_verifications" ADD CONSTRAINT "payment_verifications_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_verifications" ADD CONSTRAINT "payment_verifications_merchant_id_payment_id_fkey" FOREIGN KEY ("merchant_id", "payment_id") REFERENCES "payments"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_verifications" ADD CONSTRAINT "payment_verifications_merchant_id_usage_id_fkey" FOREIGN KEY ("merchant_id", "usage_id") REFERENCES "usage_records"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "shipping_records" ADD CONSTRAINT "shipping_records_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "shipping_records" ADD CONSTRAINT "shipping_records_merchant_id_order_id_fkey" FOREIGN KEY ("merchant_id", "order_id") REFERENCES "orders"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "shipping_records" ADD CONSTRAINT "shipping_records_merchant_id_updated_by_member_id_fkey" FOREIGN KEY ("merchant_id", "updated_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_merchant_id_created_by_member_id_fkey" FOREIGN KEY ("merchant_id", "created_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_merchant_id_document_id_fkey" FOREIGN KEY ("merchant_id", "document_id") REFERENCES "knowledge_documents"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_merchant_id_approved_by_member_id_fkey" FOREIGN KEY ("merchant_id", "approved_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_merchant_id_item_id_fkey" FOREIGN KEY ("merchant_id", "item_id") REFERENCES "knowledge_items"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_merchant_id_conversation_id_fkey" FOREIGN KEY ("merchant_id", "conversation_id") REFERENCES "conversations"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_merchant_id_trigger_message_id_fkey" FOREIGN KEY ("merchant_id", "trigger_message_id") REFERENCES "messages"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_merchant_id_report_id_fkey" FOREIGN KEY ("merchant_id", "report_id") REFERENCES "store_reports"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_run_sources" ADD CONSTRAINT "ai_run_sources_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_run_sources" ADD CONSTRAINT "ai_run_sources_merchant_id_run_id_fkey" FOREIGN KEY ("merchant_id", "run_id") REFERENCES "ai_runs"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_run_sources" ADD CONSTRAINT "ai_run_sources_merchant_id_chunk_id_fkey" FOREIGN KEY ("merchant_id", "chunk_id") REFERENCES "knowledge_chunks"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_tool_traces" ADD CONSTRAINT "ai_tool_traces_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_tool_traces" ADD CONSTRAINT "ai_tool_traces_merchant_id_run_id_fkey" FOREIGN KEY ("merchant_id", "run_id") REFERENCES "ai_runs"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_merchant_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "customer_id") REFERENCES "customers"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_merchant_id_conversation_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "conversation_id", "customer_id") REFERENCES "conversations"("merchant_id", "id", "customer_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_merchant_id_order_id_customer_id_fkey" FOREIGN KEY ("merchant_id", "order_id", "customer_id") REFERENCES "orders"("merchant_id", "id", "customer_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_merchant_id_trigger_event_id_fkey" FOREIGN KEY ("merchant_id", "trigger_event_id") REFERENCES "webhook_events"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_cases" ADD CONSTRAINT "support_cases_merchant_id_assigned_member_id_fkey" FOREIGN KEY ("merchant_id", "assigned_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_case_events" ADD CONSTRAINT "support_case_events_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_case_events" ADD CONSTRAINT "support_case_events_merchant_id_case_id_fkey" FOREIGN KEY ("merchant_id", "case_id") REFERENCES "support_cases"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_case_events" ADD CONSTRAINT "support_case_events_merchant_id_actor_member_id_fkey" FOREIGN KEY ("merchant_id", "actor_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "support_case_events" ADD CONSTRAINT "support_case_events_merchant_id_ai_run_id_fkey" FOREIGN KEY ("merchant_id", "ai_run_id") REFERENCES "ai_runs"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_wallets" ADD CONSTRAINT "credit_wallets_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_top_ups" ADD CONSTRAINT "credit_top_ups_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_top_ups" ADD CONSTRAINT "credit_top_ups_merchant_id_wallet_id_fkey" FOREIGN KEY ("merchant_id", "wallet_id") REFERENCES "credit_wallets"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_top_ups" ADD CONSTRAINT "credit_top_ups_merchant_id_evidence_id_fkey" FOREIGN KEY ("merchant_id", "evidence_id") REFERENCES "evidence_files"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_top_ups" ADD CONSTRAINT "credit_top_ups_merchant_id_requested_by_member_id_fkey" FOREIGN KEY ("merchant_id", "requested_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_top_ups" ADD CONSTRAINT "credit_top_ups_reviewed_by_role_id_fkey" FOREIGN KEY ("reviewed_by_role_id") REFERENCES "platform_roles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "service_rates" ADD CONSTRAINT "service_rates_published_by_role_id_fkey" FOREIGN KEY ("published_by_role_id") REFERENCES "platform_roles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "service_entitlements" ADD CONSTRAINT "service_entitlements_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "service_entitlements" ADD CONSTRAINT "service_entitlements_merchant_id_updated_by_member_id_fkey" FOREIGN KEY ("merchant_id", "updated_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_holds" ADD CONSTRAINT "credit_holds_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_holds" ADD CONSTRAINT "credit_holds_merchant_id_wallet_id_fkey" FOREIGN KEY ("merchant_id", "wallet_id") REFERENCES "credit_wallets"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_merchant_id_hold_id_fkey" FOREIGN KEY ("merchant_id", "hold_id") REFERENCES "credit_holds"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_merchant_id_run_id_fkey" FOREIGN KEY ("merchant_id", "run_id") REFERENCES "ai_runs"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_charge_lines" ADD CONSTRAINT "usage_charge_lines_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_charge_lines" ADD CONSTRAINT "usage_charge_lines_merchant_id_usage_id_fkey" FOREIGN KEY ("merchant_id", "usage_id") REFERENCES "usage_records"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_charge_lines" ADD CONSTRAINT "usage_charge_lines_rate_id_fkey" FOREIGN KEY ("rate_id") REFERENCES "service_rates"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_merchant_id_wallet_id_fkey" FOREIGN KEY ("merchant_id", "wallet_id") REFERENCES "credit_wallets"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_merchant_id_topup_id_fkey" FOREIGN KEY ("merchant_id", "topup_id") REFERENCES "credit_top_ups"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_merchant_id_hold_id_fkey" FOREIGN KEY ("merchant_id", "hold_id") REFERENCES "credit_holds"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_merchant_id_usage_id_fkey" FOREIGN KEY ("merchant_id", "usage_id") REFERENCES "usage_records"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_merchant_id_updated_by_member_id_fkey" FOREIGN KEY ("merchant_id", "updated_by_member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_recipients" ADD CONSTRAINT "report_recipients_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_recipients" ADD CONSTRAINT "report_recipients_merchant_id_schedule_id_fkey" FOREIGN KEY ("merchant_id", "schedule_id") REFERENCES "report_schedules"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_recipients" ADD CONSTRAINT "report_recipients_merchant_id_member_id_fkey" FOREIGN KEY ("merchant_id", "member_id") REFERENCES "merchant_members"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_recipients" ADD CONSTRAINT "report_recipients_merchant_id_channel_id_fkey" FOREIGN KEY ("merchant_id", "channel_id") REFERENCES "sales_channels"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "store_reports" ADD CONSTRAINT "store_reports_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "store_reports" ADD CONSTRAINT "store_reports_merchant_id_schedule_id_fkey" FOREIGN KEY ("merchant_id", "schedule_id") REFERENCES "report_schedules"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_merchant_id_report_id_fkey" FOREIGN KEY ("merchant_id", "report_id") REFERENCES "store_reports"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_merchant_id_recipient_id_fkey" FOREIGN KEY ("merchant_id", "recipient_id") REFERENCES "report_recipients"("merchant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "user_accounts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

