# Data Flow

Flows based on the controllers, services, migrations and SRS in this repository. See [Credit Engine Learning Pack](learning/02-credit-engine.md) for current recovery semantics.

## 1. Customer LINE message to reply

1. LINE sends an event to `POST /webhooks/line/:binding` (declared `Public()` by the LINE controller).
2. The backend verifies `x-line-signature` using HMAC-SHA256 over the raw request body with the bound store's channel secret and a constant-time comparison; missing or invalid signatures are rejected before processing (`line-signature.ts`; `line.db-spec`). LINE credentials are decrypted only in backend components that need them for webhook validation or LINE API calls; decryption failures fail closed (`line/credential-crypto.ts`; `credential-crypto.spec`).
3. The destination is matched to the bound LINE OA, the event is deduplicated, and the message/event is stored for the bound store under tenant isolation (forced row-level security on tenant tables).
4. The AI assistant processes the message: tools are bound server-side to the store/customer, tool arguments use strict schemas, untrusted data is wrapped, and limits are 4 tool rounds / 6 model calls (`assistant/*`; `assistant.db-spec`, `tools.spec`). A credit reservation is made before every model call; tools and mutations remain subject to server-side authorization and tenant isolation (`common/authority.ts`; `auth.guard.ts`).
5. Order confirmations produced through the assistant are deterministic and hash-bound; any mutation re-checks roles under row lock (`assistant.db-spec`; `tools.spec`; `common/authority.ts`).
6. A reply is sent through the LINE API using backend-held credentials. If the customer needs a human, `POST /store/conversations/:id/takeover` and `POST /store/conversations/:id/messages` allow `OWNER`/`STAFF` handling.
7. Live LINE is not verified (`controls.md`).

## 2. Order draft to shipping

1. A draft order is created/updated via `POST /orders`, `PUT /orders/:id/items`, `POST /orders/:id/waiting-variant`, or `POST /orders/:id/resume-draft`; access follows the deny-by-default guard and tenant isolation (forced RLS).
2. Confirmation uses `POST /orders/:id/confirm`; order confirmation is deterministic and hash-bound (`assistant/*`; `assistant.db-spec`, `tools.spec`). Roles are re-checked under row lock in mutations (`common/authority.ts`).
3. Reservation/state changes are governed by database constraints and tenant isolation (forced RLS, composite `(merchant_id,id)` foreign keys); stale/expired drafts can be handled via `POST /orders/:id/cancel` and `POST /orders/reconcile-expired`. Requirement SEC-08 calls for transactions/constraints/idempotency here; `controls.md` does not detail those order/credit flows.
4. Payment evidence is uploaded via `POST /orders/:id/evidence`. Files are checked by content signature, limited to 5 MB, stored under private object keys `<merchantId>/<kind>/<uuid>` in path-traversal-safe local storage with no public URLs (`storage/object-storage.ts`; `orders.db-spec`).
5. The Store Owner reviews evidence via `GET /evidence/:id` (served with `Content-Disposition: attachment` and sandbox CSP; `StoreRoles("OWNER")`) and verifies payment via `POST /payments/:id/verify` (`StoreRoles("OWNER")`). Verification is a security-relevant mutation under the guard, row-lock role re-check, and audit logging.
6. Shipping proceeds via `POST /orders/:id/ship` and completion via `POST /orders/:id/complete`; address updates use `PUT /orders/:id/address`.

## 3. Knowledge upload to retrieval

1. An Owner uploads a document via `POST /store/knowledge/documents` (`StoreRoles("OWNER")`); bodies are strictly validated and uploads are limited to 10 MB for knowledge (`controls.md`).
2. The document is reviewed and may be edited via `POST /store/knowledge/:id/edit` (`StoreRoles("OWNER")`).
3. The Owner approves the document via `POST /store/knowledge/:id/approve` (`StoreRoles("OWNER")`); requirement SEC-07 calls for human approval and tenant/approval/version filters.
4. Embedding is generated; a credit reservation is made before every model call (`assistant/*`; `assistant.db-spec`, `tools.spec`). Re-embedding can be requested with `POST /store/knowledge/:id/reindex`; documents can be archived with `POST /store/knowledge/:id/archive`.
5. Retrieval happens through `POST /store/knowledge/search` (`OWNER`/`STAFF`) and AI assistant retrieval. Forced RLS enforces tenant isolation; retrieved knowledge is wrapped as untrusted data and kept separate from trusted instructions, and tools stay scoped server-side (`controls.md`; SEC-07).
6. Live OpenAI is not verified (`controls.md`).

## 4. Daily report to delivery

1. An Owner configures the schedule via `PUT /store/reports/schedule` and recipients via `POST /store/reports/recipients` (removal via `DELETE /store/reports/recipients/:id`).
2. The report scheduler runs on `REPORT_SCHEDULER_SECONDS`; a report can also be generated manually via `POST /store/reports/generate` (`OWNER`/`STAFF`).
3. An optional AI narrative uses the assistant/model path; credit reservation occurs before every model call (`controls.md`).
4. The report is delivered to verified recipients. Per SEC-13, unverified or disconnected channels cannot deliver reports and `requirements.txt` requires verified recipients; `controls.md` does not detail the recipient-verification flow, and live LINE is not verified.
5. The generated report is retrievable via `GET /store/reports/:id` (`OWNER`/`STAFF`). Security-relevant actions are written to append-only `audit_logs` without secrets or PII in metadata.
