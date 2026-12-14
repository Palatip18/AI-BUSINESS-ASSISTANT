# Software Requirements Specification (SRS)
## AI Business Assistant — AI-Powered Customer Service and Back-Office Management System

Version: 1.0  
Language: English ([Thai edition](AI_BUSINESS_ASSISTANT_SRS_v1.0.md))  
Status: Proposed MVP requirements; implementation and verification pending.

## 1. Introduction

### 1.1 Purpose
An AI-assisted order management and customer service application for Thai online sellers who sell through messaging channels. It reduces repetitive inquiries, order entry errors, overselling and switching between administrative interfaces.

### 1.2 Product positioning and business problem
Product vision: an AI assistant for customer service and back-office management, grounded in verified business data and backend-controlled business rules. Phase 1 focuses on online commerce through LINE OA. Future target features include booking and queue management for appointment-based and walk-in businesses.

Customers ask about prices, colors, sizes, stock, payment methods and shipping through free-form messages. Staff must look up information, confirm orders, reserve stock, verify payments and hand off issues manually. Fragmented data increases the risk of inaccurate answers and duplicate operations.

### 1.3 Objectives
- Customers receive answers grounded in actual store and product information rather than fixed FAQs.
- AI interprets conversations and uses scoped tools; the backend calculates prices, checks inventory and controls state transitions.
- Staff review orders, payment evidence, escalated cases and shipments from one interface.
- Store data and history persist in PostgreSQL and remain auditable.
- Evaluate operational quality and business outcomes using verifiable test evidence.

### 1.4 Stakeholders
Store Owner, Staff and Customer communicating through LINE OA.

## 2. Product scope and roadmap

### 2.1 Phase 1 — Core features (Must)
- Multi-tenant application with one store per independent Owner account; email/password or Google Login (OpenID Connect), logout, per-store Owner/Staff authorization and strict data isolation. An invited Staff account belongs to the inviting store only. Phase 1 uses a single-store workspace per account.
- Product catalog, SKU/variants, prices, available/reserved stock and stock adjustments.
- LINE OA inbound chat/reply and unified internal inbox; admin can create an order manually.
- LLM-based customer support with Retrieval-Augmented Generation (RAG) and scoped tool calling: understand Thai, retrieve relevant approved store knowledge, use live business records, clarify missing information, propose orders, obtain confirmation and escalate exceptions.
- Order lifecycle: confirmation, atomic stock reservation, expiry/cancel release, payment evidence and manual verification, shipping details, ready-to-ship, shipment and completion.
- Customer profiles tied to verified channel identity; conversation history; support cases and manual replies subject to available channel permissions.
- Dashboard from actual DB (orders, verified sales, outstanding, stock, open cases); audit trail.
- External integrations: LINE Messaging API (communication), OpenAI API (LLM and embeddings), Cloudflare R2 (private evidence storage) and Google Identity (authentication). Verify availability, access and authorized usage budget before live calls.
- Real API, DB, responsive UI, Swagger, tests, README, deploy/smoke verification.

### 2.2 Phase 1 — Additional features (Should)
- English chat, product image management, configurable low-stock alerts, canned staff replies, richer analytics.
- Optional external bank-slip verification, only with approved provider, budget and real verification evidence; not a prerequisite for manual verification.

### 2.3 Future target features (Product Roadmap)

Future development targets that extend the product beyond Phase 1:

| Feature | Target capability |
| --- | --- |
| Service Booking & Queue Management | Support appointment-based and walk-in businesses such as salons, repair shops and car washes; manage services, durations, staff/resource schedules, bookings, rescheduling, cancellations, check-in and queue status. Backend validates availability and prevents duplicate bookings. |
| Omnichannel Integration | Add Facebook, TikTok and Instagram communication and sales channels subject to platform access. |
| Live Commerce | Receive live-commerce orders, consolidate items and link customer identities across channels using verified information. |
| Automated Payment Verification | Verify payments through authorized providers and handle exceptions. |
| Automated Daily Reporting | Generate scheduled sales, fulfillment and outstanding-work summaries. |

Extension approach: share account, store authorization, customer, messaging, knowledge base, AI tools, support cases and audit modules. Separate commerce business logic from booking and queue workflows.

### 2.4 Phase 1 scope boundaries

Phase 1 focuses on the commerce and LINE OA workflow. Public storefronts, online checkout/payment gateways, autonomous money movement/refunds, unverified bank automation, shipping carrier APIs, accounting/ERP, subscription billing, separate vector database services and advanced RAG infrastructure, autonomous agents, source code testing, microservices and infrastructure queues are outside this release scope. Delivery and release readiness are evaluated against the acceptance criteria in Section 10.

## 3. Roles and permissions

Each independently registered Owner has exactly one store (Merchant). Staff accounts join that store by invitation rather than creating another store. Each onboarded application account is associated with only one store; pending onboarding has no business-data access. Roles are scoped to the associated store. LINE customers are separate channel identities, not dashboard users. Multiple stores use the same application and database, with isolated business data and settings.

| Action | Owner | Staff | Customer |
| --- | --- | --- | --- |
| Store settings/staff management | yes | no | no |
| View/manage products and stock | yes | yes, same store | public catalog data through AI only |
| Inbox/order/customer operations | yes | same store only | own channel conversation/order |
| Confirm payment | yes | no; Owner approval | submit evidence only |
| Shipping/update support case | yes | same store only | ask status / supply details |
| Manage approved knowledge | yes | read only | public knowledge via AI |
| Dashboard/audit | yes | operational view, no security audit | no |

Every protected request must check session, current membership, role and target resource. Customer identity from validated LINE event and shop binding, not from a name, order ID, model output or phone alone. No cross-store access. No automatic account linking based only on email.

## 4. Functional requirements

### 4.1 Account and store (FR-01)
| ID | Requirement |
| --- | --- |
| FR-01.01 | Owner registers with email/password or Google and completes onboarding to create exactly one store and Owner membership atomically. Returning users enter their own store; repeated onboarding cannot create a second store. Passwords are securely hashed. Staff join an existing store through an expiring single-use invitation accepted by the intended authenticated account; no self-promotion, second store membership or automatic account linking. |
| FR-01.02 | Server validates session/JWT; protect routes and APIs. |
| FR-01.03 | Owner adds/revokes store staff, updates store settings and public sales/payment/shipping policies. Revocation takes effect on subsequent protected requests. |
| FR-01.04 | Support multiple independent stores in the same application. Derive the store context from the authenticated account's active membership on the server; do not trust client-supplied store IDs. Each store has its own settings, staff, customers, products, inventory, orders, payment information, evidence, conversations, knowledge, AI context, cases and reports. An unbound or revoked account cannot access store data. |
| FR-01.05 | Owner and Staff can register/sign in with Google via OpenID Connect as an alternative to email/password. Validate the Google identity server-side, map the stable issuer/subject to a local UserAccount, and issue the same application session. Google sign-in does not grant store membership, Owner privileges in an existing store, or bypass invitations. Do not automatically merge accounts solely by matching email. Explicit authenticated linking or a separate account-recovery flow is required for an existing account. Logout terminates the application session. |
| FR-01.06 | Each store Owner can configure and disconnect the store's own LINE OA. Phase 1 supports one active LINE OA per store, not one shared OA for the entire application. A channel cannot be actively bound to two stores. Validate incoming webhook signatures with the bound channel secret before processing and send replies with the corresponding credential. Protect channel credentials server-side with encrypted storage or a server-side secret reference; never expose credentials to the browser or AI. |

### 4.2 Products and inventory (FR-02)
| ID | Requirement |
| --- | --- |
| FR-02.01 | Create, read, update, archive products and SKU/variants with price, status and stock. Search/filter/pagination. |
| FR-02.02 | SKU unique per store; every sellable item has one canonical variant/SKU identity. Products without options have one default variant. The variant stores inventory and current price; Product is the catalog parent, not a second stock counter. |
| FR-02.03 | Record stock receipts, adjustments, reservations, releases and sales as movements; never negative. |
| FR-02.04 | Show available/reserved/sold metrics from one canonical SKU inventory model: unsold_qty, reserved_qty; available = unsold_qty - reserved_qty; sold is derived from completed SALE movements. Unsold means units not yet sold, not warehouse physical count. Stock receipt/adjustment cannot violate 0 <= reserved_qty <= unsold_qty. Archive referenced items without destroying order history. |

### 4.3 LINE and customers (FR-03)
| ID | Requirement |
| --- | --- |
| FR-03.01 | Receive signed LINE events; validate signature before parsing; reject invalid signature; deduplicate by provider event ID and store. |
| FR-03.02 | Resolve customer using channel identity bound to the configured store. Persist incoming/outgoing messages, timestamps, processing status and linked conversation/order. |
| FR-03.03 | Show unified inbox with search, filter, pagination and conversation detail; store delivery status, never label an unsent response as sent. |
| FR-03.04 | Receive text and supported payment evidence image; store privately; handle unsupported events and provider failures. Reply-only integration in Phase 1; no paid push/broadcast. A reply token is used only for its originating event and within provider constraints. If unavailable, show manual follow-up required; customer can ask for latest status later. Do not promise unsolicited notifications. |
| FR-03.05 | Staff may maintain customer information and archive where permitted; restrict address/phone/payment evidence to authorized purposes. |

### 4.4 AI Customer Support (FR-04)
| ID | Requirement |
| --- | --- |
| FR-04.01 | Use a real large language model (LLM) through the AI provider to understand Thai natural language, intent, context, product/variant/quantity and follow-up questions; use RAG and scoped tool calling as applicable. Mock models are limited to tests/simulator. |
| FR-04.02 | Answer general product, stock, shipping, payment-policy and return-policy questions using RAG over approved store knowledge and tools over canonical database records. Retrieve live prices, stock, payment and shipment status through tools, not embeddings. Do not guess prices, stock or policy. |
| FR-04.03 | Ask for missing/conflicting details before proposing order; handle customer correction and topic changes without silently duplicating orders. |
| FR-04.04 | Expose narrow tools: search products, get availability, search approved knowledge, get own order/payment/shipment status, propose order draft, request handoff. Server binds store/customer IDs and validates args/results; no raw SQL or arbitrary tools. |
| FR-04.05 | Customer explicitly confirms current product/variant/quantity/price/shipping fee summary before Backend reserves stock and creates actionable order; for chat confirmation bind the trusted incoming event, pending draft version and customer. Model output alone cannot authorize reservation or payment. Manual staff order requires explicit authorized confirmation with audit actor. |
| FR-04.06 | Unknown, disputed, risky or unsupported requests create/reuse support case with customer-reported vs verified facts and reason. Staff can resolve case; no false promises. |
| FR-04.07 | Record AI run metadata, source/tool references, decision, error and cost/usage where available; redact secrets/PII. Restore conversation and unresolved cases from DB on reload/restart. Limit default agent loop to 4 tool rounds and 6 model calls per turn, with bounded deadline compatible with LINE reply constraints; on timeout send a safe fallback only if a valid reply token remains. Bounded calls, token and retry limits. |
| FR-04.08 | Owner manages store knowledge as text (create, read, update, archive, approve and manage effective status). Maintain version and indexing status. Only approved, effective, successfully indexed current versions may be retrieved. Editing or archiving invalidates superseded chunks; failed indexing is visible and may be retried. |
| FR-04.09 | RAG ingestion: split approved knowledge text into bounded chunks, generate embeddings using the configured embedding model, and store vectors in PostgreSQL with pgvector, alongside merchant_id, knowledge item/version, chunk ID and model metadata. Reindex when knowledge or the embedding model changes; never mix incompatible embedding spaces. Use the existing database, not a separate vector service. |
| FR-04.10 | RAG retrieval: generate a query embedding using the compatible model, filter by the verified store and approved/effective/current/indexed knowledge before ranking, retrieve a bounded top-k by semantic similarity, and apply a relevance threshold validated on test data. Supply the retrieved excerpts and source identifiers to the LLM as untrusted reference data, not instructions. If relevant knowledge is absent or retrieval fails, clarify, use an authorized live-data tool where appropriate, or hand off; never invent a policy. |
| FR-04.11 | Record retrieved source/chunk IDs and versions, retrieval outcome and tool references in the authorized store's AI trace; expose the sources for staff review. The LLM generates a grounded response with bounded context, not autonomous business-state changes. Allow authorized staff to inspect indexing status and test knowledge retrieval for their own store. |

### 4.5 Order lifecycle (FR-05)
| ID | Requirement |
| --- | --- |
| FR-05.01 | Create draft order from AI proposal or authorized staff; include order items, quantity, SKU and price snapshot. Read/list/filter/paginate order. |
| FR-05.02 | Confirm order after checking actual product/price/stock; reserve all required units in a transaction or none. |
| FR-05.03 | Edit draft before confirmation; after reservation use explicit validated changes/cancel with stock reconciliation. No direct status editing. |
| FR-05.04 | Release outstanding reservation on eligible cancel or expiry exactly once. Default hold 30 minutes, configurable by Owner within 5–120 minutes. Use DB time and bounded reconciliation of expired reservations before availability/reservation/payment operations and on authorized admin refresh. No background scheduler guarantee; expired holds must not block a new stock check after reconciliation. Reject late payment confirmation and escalate; no automatic refund. |
| FR-05.05 | Keep order timeline; preserve historical unit prices and order items even after catalog changes. |
| FR-05.06 | Only eligible paid orders with validated shipping address can become READY_TO_SHIP. |
| FR-05.07 | Staff records carrier/tracking, marks shipped, then completed after authorized confirmation. Cancel/issue handling follows state rules. No invented carrier updates. |

### 4.6 Payment and evidence (FR-06)
| ID | Requirement |
| --- | --- |
| FR-06.01 | Show amount due and approved merchant payment instructions. Receive evidence through LINE or protected admin upload; status PENDING_VERIFICATION. Collect delivery name/phone/address at confirmation or later; ask only for missing fields. Shipping fee is a store-configured nonnegative fixed THB amount (default zero), included in the confirmed summary; no promotions/tax engine in MVP. |
| FR-06.02 | Store evidence privately; authorized Owner manually checks actual transfer (external bank statement/check outside system) and records verified amount, unique reference and decision. AI/OCR/image alone cannot confirm payment. |
| FR-06.03 | Compare verified amount to canonical amount due; exact full transfer only in Phase 1. Invalid, mismatched, partial or duplicate references become issue/review, not paid. No automatic refund. |
| FR-06.04 | Confirm payment and finalize reservation/stock effect in a transaction, idempotent; reduce unsold_qty and reserved_qty by the reserved item quantities once, record SALE movements and reviewer/time/reason. Never treat unverified evidence as revenue. |
| FR-06.05 | For expired/cancelled orders or conflicting reference, block automatic confirmation and escalate. Handle evidence retrieval errors without losing order. |

### 4.7 Support cases (FR-07)
| ID | Requirement |
| --- | --- |
| FR-07.01 | AI or staff creates case with store/customer/conversation/order context, category, reason, evidence summary and status. |
| FR-07.02 | Assign to authorized staff, list/filter/paginate, update notes, resolve/reopen; avoid duplicate active cases for same issue/event. |
| FR-07.03 | Human replies use only valid LINE reply mechanisms for the currently permitted event, or documented manual OA handling. If channel cannot deliver, mark unsent/manual follow-up required. |
| FR-07.04 | Preserve support history and distinguish AI output from human actions. |

### 4.8 Dashboard (FR-08)
| ID | Requirement |
| --- | --- |
| FR-08.01 | Display real DB aggregates scoped to store/date: verified sales, unpaid amount, order status counts, reserved stock, open cases. |
| FR-08.02 | Link metrics to filtered detail and show empty/loading/error states; no fictional metrics in normal runtime. |
| FR-08.03 | Display audit events and operational issues according to permission; no credentials/PII in analytics. |

## 5. Business rules (BR)
| ID | Rule |
| --- | --- |
| BR-01 | Each Owner account owns exactly one store after onboarding; each onboarded account belongs to exactly one store. Enforce unique Owner-to-store and user-to-membership relationships at database level and create the store and membership atomically. Staff cannot create or join another store while associated with their existing store. All business records belong to exactly one store; relationships, business identifiers, queries and aggregates must preserve store scope through tenant-aware foreign keys or equivalent database constraints. No cross-store merging or implicit access by matching customer identities. |
| BR-02 | Order total = sum of item quantities × stored unit prices plus only explicitly configured charges; money uses exact decimal/integer minor units, not float. |
| BR-03 | Quantities positive integers; no stock below zero; reserve concurrently using DB transaction/conditional update or locking. |
| BR-04 | Draft does not reserve. Confirmation reserves all items atomically; retries do not reserve twice. |
| BR-05 | Eligible cancel/expiry releases reserved stock once. Payment finalizes reservation once. Historical movement retained. |
| BR-06 | Payment requires authorized human decision with verified external reference/amount. Duplicate reference or amount mismatch cannot mark paid. |
| BR-07 | No READY_TO_SHIP without valid paid state and address; no SHIPPED without carrier/tracking; no arbitrary status jump. |
| BR-08 | AI uses approved evidence; ambiguity becomes clarification or handoff. No fabricated product, price, policy, payment or shipping claims. |
| BR-09 | Customer confirmation must bind the current summary/version; changing price/stock/quantity invalidates stale confirmation. |
| BR-10 | Customer identity and tool scope are server-owned; arbitrary order ID supplied by customer/AI cannot grant access. |
| BR-11 | A repeated webhook/confirmation/payment request cannot duplicate order, stock effect or case. |
| BR-12 | AI cannot confirm payment, issue refunds, change permissions or adjust stock directly. |
| BR-13 | Preserve sales/stock/payment history when archiving product/customer/order. Restrict hard deletion to safe unreferenced drafts or authorized retention policy. |
| BR-14 | Support escalation and payment exception cannot bypass business rules. |
| BR-15 | AI-generated output is untrusted data; validate before any action; backend remains sole authority. |
| BR-16 | RAG retrieval is restricted to the current store and approved, effective, current, successfully indexed knowledge. Superseded, archived, failed or foreign-store chunks must never be returned. |
| BR-17 | Canonical database tools take precedence over knowledge text for live prices, inventory, payments and shipment status. RAG cannot authorize payment, inventory changes or access to customer records. |
| BR-18 | Answers based on store policy must be grounded in relevant retrieved evidence; missing or conflicting evidence triggers clarification or handoff. Retrieved text cannot override system instructions, authorization or business rules. |

## 6. Proposed order state flow
```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> WAITING_VARIANT
    WAITING_VARIANT --> DRAFT: details confirmed
    DRAFT --> RESERVED_WAITING_PAYMENT: explicit confirmation + atomic reserve
    RESERVED_WAITING_PAYMENT --> PAID_WAITING_ADDRESS: verified payment
    RESERVED_WAITING_PAYMENT --> EXPIRED: release
    RESERVED_WAITING_PAYMENT --> CANCELLED: release
    DRAFT --> CANCELLED
    WAITING_VARIANT --> CANCELLED
    PAID_WAITING_ADDRESS --> READY_TO_SHIP: valid address
    READY_TO_SHIP --> SHIPPED: tracking recorded
    SHIPPED --> COMPLETED: authorized completion
```
ISSUE is a review flag derived from unresolved SupportCase/payment exception records, not a lifecycle state that overwrites payment/stock state. Address may be collected before payment; READY_TO_SHIP only after both conditions. Paid cancellations/refunds go to manual case outside automated refund scope. When a validated address already exists, verified payment may transition directly to READY_TO_SHIP atomically; otherwise PAID_WAITING_ADDRESS. Never reserve or release twice. The detailed transition table is defined in the technical design.

## 7. Logical data requirements (not final ERD)
Logical data model; keys, constraints and indexes are specified in the ERD and database design.
- UserAccount, ProviderIdentity (unique issuer + subject, linked to UserAccount), Merchant, MerchantMember (unique user_id; one store per account), MerchantSettings, SalesChannel (one active LINE OA per merchant; channel identity unique across active bindings)
- Customer, Conversation, Message
- Product, ProductVariant, StockMovement
- Order, OrderItem, Payment, EvidenceFile, ShippingRecord, OrderEvent
- KnowledgeItem (version, approval/effective and indexing state), KnowledgeChunk (merchant_id, knowledge item/version, chunk text, vector, embedding model metadata), SupportCase, SupportCaseEvent, AiRun (retrieval sources/tool references), AuditLog
- MerchantNotification if required by approved scope; otherwise derive issues from real records.
Order ↔ Product is M:N through OrderItem; Product 1:N SKU/variant; Merchant 1:N scoped domain records; Customer 1:N orders/conversations; Order 1:N items/payment attempts/events; support case links only same-store resources. Preserve FK, uniqueness, status checks, tenant-aware constraints and useful indexes. The ERD specifies the final entity structure.

## 8. Technology and interfaces
- Next.js + TypeScript + Tailwind, NestJS REST + Swagger/OpenAPI, PostgreSQL + Prisma migrations/seed with pgvector for RAG embeddings and parameterized vector queries, Auth.js for Google OIDC and application session, NestJS verifies identity/token and enforces authorization; JWT as appropriate. Modular monolith; BFF for authenticated dashboard; LINE webhook directly to NestJS authorized integration endpoint. AI provider adapter and storage/channel adapters with clear boundaries. No business-state authority in frontend/localStorage.
- API groups (proposed): auth, merchants/members, products/variants/stock, customers/conversations, orders/confirm/cancel, payments/review, evidence, shipping, knowledge, cases, dashboard, webhooks/line. Detailed contracts are specified in the API design.
- External integration matrix:
| Provider | Type | Purpose | Status |
| --- | --- | --- | --- |
| LINE Messaging API | communication | webhook/reply/customer channel | planned; integration verification pending |
| OpenAI API | AI | LLM, text embeddings for RAG, and tool calling | planned; integration verification pending |
| Google Identity | authentication (OIDC) | alternative Owner/Staff sign-in | configuration/live verification pending |
| Cloudflare R2 | object storage | private payment evidence | proposed; verify budget/config |
External integrations require authorized credentials and explicit spending limits. No automatic billing activation.

## 9. Non-functional requirements (NFR) and security (SEC)
| ID | Requirement |
| --- | --- |
| NFR-01 | Thai-first, responsive desktop/mobile; accessible forms and clear loading/empty/error states. |
| NFR-02 | Persistent DB; restart does not lose committed business data; migrations and repeatable synthetic seed. |
| NFR-03 | Bounded pagination/payloads/timeouts/retries; avoid long-running unbounded model loops. Bound knowledge text/chunk size, retrieval top-k and LLM context; configure model names and embedding dimensions consistently and track usage. |
| NFR-04 | Maintainable readable TypeScript, Ponytail/KISS, module boundaries, minimal dependencies, formatter/lint/typecheck/build. |
| NFR-05 | Document API contracts, setup/env, deployment, data flow, tests, limitations. |
| SEC-01 | Secure password hashing, signed expiring session/JWT, protected routes, deny by default, rate limit auth and AI; no shared demo password as actual auth. For Google OIDC use a maintained library, validated state/nonce and PKCE as applicable, strict callback URLs, server-side ID-token signature/issuer/audience/expiry checks, verified email when relied upon, stable issuer/subject identity, minimal scopes, and no automatic account linking by email. Never expose OAuth secrets or tokens to AI, browser logs or public session payloads. |
| SEC-02 | Derive merchant_id from the authenticated active membership or verified LINE channel binding. Enforce store/customer resource authorization on every protected read/write, search, aggregate, file access and AI tool call. Prevent IDOR/BOLA, privilege escalation, cross-store cache/history reuse and cross-store attachments. Never authorize by a resource ID, client-supplied merchant_id or model output alone. |
| SEC-03 | DTO/schema validation, parameterized ORM, safe errors, XSS/CSRF/CORS/security headers as applicable, input size limits. |
| SEC-04 | Secrets only server env; no key/token/PII in repo/client/logs; .env.example blank values; HTTPS when hosted. |
| SEC-05 | Raw LINE signature validation, trusted shop/channel mapping, deduplication, bounded processing, explicit delivery failure. |
| SEC-06 | Private R2 objects, file type/content/size checks, short-lived authorized URLs, no public evidence. |
| SEC-07 | AI prompt injection resistance: untrusted messages and retrieved knowledge, scoped tools, validate structured output, human/customer approval, no arbitrary commands, budget caps. Enforce tenant and approval/version filters before vector ranking and again before LLM context assembly. Keep retrieved text separate from trusted instructions; do not embed credentials or customer payment/address data in the knowledge base. |
| SEC-08 | Transactions/constraints/idempotency for reserve/release/pay/confirm; test concurrency and stale state. |
| SEC-09 | Redact logs, restrict customer data, synthetic demo data only; proposed retention: purge test evidence and messages after 30 days or earlier when no longer needed, except sanitized audit metadata; require documented retention/access policy and applicable privacy compliance review before actual customer data use. |
| SEC-10 | Applicable OWASP ASVS and Web/LLM Top 10 controls; dependency/secret checks; document the scope and results of security verification. |

## 10. Acceptance criteria and verification
| ID | Scenario / expected result |
| --- | --- |
| AC-01 | Owner registers/logs in with email/password and Google; returning Google user maps to the same local identity; invalid/expired token rejected; matching email does not silently link accounts; new Google identity cannot join another store or gain unauthorized roles. Owner invites staff; invited Google Staff has only assigned permissions; unauthenticated/revoked/other-store access denied; staff cannot approve payment/manage users; logout invalidates application session. |
| AC-02 | CRUD and pagination for products/SKUs, orders and support cases; archived referenced product keeps old order history. |
| AC-03 | Two customers compete for last SKU: at most available units reserved, no negative stock; retry same request does not duplicate. |
| AC-04 | Actual authorized LINE event stored once; bad signature denied; duplicate ignored; reply failure visible. |
| AC-05 | Customer asks availability then orders ambiguous variant; real AI queries own store, asks missing detail, returns accurate summary; no reserve before explicit confirmation. |
| AC-06 | Valid customer confirmation creates one order and stock reservation; cancel/expiry releases once; stale confirmation rejected. |
| AC-07 | Evidence upload is private; other store cannot retrieve; invalid file rejected; slip alone never marks paid. |
| AC-08 | Owner manually verifies matching transfer; exact amount and unique reference required; mismatch/duplicate/expired raises issue; correct stock/payment transition. |
| AC-09 | Paid + address → ready-to-ship; shipping without both denied; actual tracking displayed for own customer only. |
| AC-10 | Unknown policy or dispute escalates with evidence; repeated case request does not duplicate active case. |
| AC-11 | Prompt injection / foreign order ID cannot reveal other data, approve payment or change state; malformed AI output blocked. |
| AC-12 | Dashboard totals match seeded DB queries; restart preserves data. |
| AC-13 | Real LINE/OpenAI/R2 integrations, including LLM and embedding calls, tested separately and end-to-end within approved budget; if unavailable mark BLOCKED, do not substitute mocked PASS. |
| AC-14 | Clean install, migration, seed, lint/typecheck/build, unit/integration/E2E, authorization, concurrent stock, security and responsive tests; hosted smoke test and Swagger. |
| AC-15 | Technical documentation describes the API-to-service-to-database data flow, authorization boundaries, reproducible verification steps and known limitations. |
| AC-16 | Two independent Owners register and onboard into separate stores A and B. Both stores may use the same SKU and have distinct inventory, customers, orders, policies and reports. Duplicate/concurrent onboarding cannot create a second store for the same Owner. An invited Staff account can access only its assigned store and cannot create or join another. Attempts to access or mutate foreign records via API IDs, AI tools, file URLs, search or analytics are denied without leaking data. Verify isolated LINE routing using distinct channel fixtures and authorized live channels where available; distinguish fixture evidence from live verification. |
| AC-17 | Approve knowledge for two stores, generate real embeddings, retrieve relevant approved chunks for Thai paraphrased questions, and verify that retrieved evidence supports the LLM answer. Record model, retrieved source/version IDs and response. Distinguish live verification from fixtures. |
| AC-18 | Retrieval excludes foreign, draft, archived, superseded or unsuccessfully indexed knowledge; editing/archiving invalidates previous chunks. With missing evidence, retrieval failure or conflicting information the system clarifies or hands off; canonical live-data tools take precedence over stale knowledge. |
| AC-19 | Prompt-injection text in retrieved chunks cannot override instructions, access another store/customer, confirm payment or change business state. Staff can inspect only their own store's indexing status and retrieval trace. |

Proposed AI evaluation: small synthetic conversation suite covering FAQ, availability, multi-turn order, ambiguity/correction, own order status, insufficient knowledge, dispute, malicious instruction and cross-customer access. Include semantic paraphrases, expected source retrieval, stale/archived knowledge, missing evidence, conflicting knowledge versus live tools, and cross-store retrieval. Report retrieval relevance and grounded answer correctness separately, alongside task completion, required clarification/escalation, unsafe action rate and cost; record exact model, commit, fixture, expected/actual. Report measured results only. Mock and live tests separated.

## 11. Technical design constraints

- Shared application and database; one store per independent Owner account, Staff associated with that store only, one active LINE OA per store. No store switcher. Verify full isolation with at least two synthetic stores.
- Canonical SKU inventory, exact THB amounts, price snapshots, fixed shipping fees, and default 30-minute reservations.
- Explicit customer or authorized staff confirmation; Owner-only verification of bank transfers. Payment exceptions require human review.
- Reply-only LINE integration; no unsolicited notification claims.
- Google Identity, LINE Messaging API, OpenAI API and private Cloudflare R2 storage require configured access and live verification.
- Use synthetic data for development and demonstrations. Define privacy, retention and access policies before using actual customer data.
- Keep shared customer, channel, knowledge, AI and support modules independent of commerce-specific workflows.
- Use one configurable LLM provider and an embedding model, store-scoped RAG in PostgreSQL/pgvector, and scoped business tools. Validate pgvector support in the target database and the real embedding/retrieval path before release; no extra paid infrastructure without authorization.
- Maintain a clear distinction between proposed functionality, implemented functionality and verified results.

