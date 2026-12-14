# Software Requirements Specification (SRS)
## AI Business Assistant — AI-Powered Customer Service and Back-Office Management System

Version: 1.0  
Language: English ([Thai edition](AI_BUSINESS_ASSISTANT_SRS_v1.0.md))  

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

### 1.4 Users and customers

The application has four user roles: Platform Owner, Platform Staff, Store Owner and Store Staff.

Store customers contact the store through LINE OA to ask about products, place orders, submit payment evidence and check order status. They do not register or sign in to AI Business Assistant.

## 2. Product scope and roadmap

### 2.1 Phase 1 — Core features (Must)
- Multi-tenant application with one store per independent Store Owner account and invited Store Staff. Support email/password or Google Login (OpenID Connect), logout, separate platform and store authorization, and strict tenant isolation.
- Platform administration for store directory and account status, platform staff account management and platform-level audit history according to role.
- General merchandise catalog with store-defined categories and attributes, SKU/variants, prices, available/reserved stock and stock adjustments.
- LINE OA inbound chat/reply and unified internal inbox; admin can create an order manually.
- LLM-based customer support with Retrieval-Augmented Generation (RAG) and scoped tool calling: understand Thai, retrieve relevant approved store knowledge, use live business records, clarify missing information, propose orders, obtain confirmation and escalate exceptions.
- Order lifecycle: confirmation, atomic stock reservation, expiry/cancel release, payment evidence and manual verification, shipping details, ready-to-ship, shipment and completion.
- Customer profiles tied to verified channel identity; conversation history; support cases and manual replies subject to available channel permissions.
- Two dashboard scopes: Platform Dashboard for system health, operational performance, failure reasons and costs according to platform permissions; Store Dashboard for own-store sales, orders, stock, outstanding work, AI performance and service charges. Both use shared measured operational data with separate authorization scopes.
- Automated AI daily reports at store-configured times: verified sales, items and orders awaiting shipment, and outstanding work, with a detailed picking list. Deliver via the store's LINE OA to multiple configured and verified recipient userIds.
- External integrations: LINE Messaging API (communication), OpenAI API (LLM and embeddings), Cloudflare R2 (private evidence and knowledge document storage) and Google Identity (authentication). Verify availability, access and authorized usage budget before live calls.
- Real API, DB, responsive UI, Swagger, tests, README, deploy/smoke verification.

- Store Owner AI on/off control; continue recording incoming messages while AI is disabled.
- Per-store service-credit wallets with simulated manual and automatic QR top-ups, balance enforcement, actual token usage metering, credit deductions and transaction history. Phase 1 does not accept real money for credit top-ups.

- Knowledge base supports manual form entry and text-extractable PDF, DOCX and TXT document imports, reviewed and approved before RAG indexing.

### 2.2 Phase 1 — Additional features (Should)
- English chat, product image management, configurable low-stock alerts, canned staff replies, richer analytics.
- Paid optional automatic transfer verification through an approved external provider with verified transaction evidence. Stores may enable the add-on at the published service rate subject to available credits and provider readiness.

### 2.3 Future target features (Product Roadmap)

Future development targets that extend the product beyond Phase 1:

| Feature | Target capability |
| --- | --- |
| Service Booking & Queue Management | Support appointment-based and walk-in businesses such as salons, repair shops and car washes; manage services, durations, staff/resource schedules, bookings, rescheduling, cancellations, check-in and queue status. Backend validates availability and prevents duplicate bookings. |
| Omnichannel Integration | Add Facebook Messenger, Instagram DM and TikTok subject to platform access, consolidate messages in the store inbox, and reuse the AI engine and store business data. |
| Live Commerce | Receive live-commerce orders, consolidate items and link customer identities across channels using verified information. |
| Real-money Credit Top-ups | Connect payment channels, verify actual transactions and automatically credit the wallet. |
| Extended Knowledge Import | Import content from authorized URLs and extract text from scanned documents with OCR for review before knowledge-base updates. |
| Online Storefront and AI Live Chat | Display products, accept orders and let customers chat with AI on the store website, with conversation history retained in the store's system. |

Extension approach: share account, store authorization, customer, messaging, knowledge base, AI tools, support cases and audit modules. Separate commerce business logic from booking and queue workflows.

### 2.4 Phase 1 delivery scope

Phase 1 uses LINE OA as the sole customer messaging channel, with one independently connected LINE OA per store. The release supports sales from product inquiries and order intake to payment verification and fulfillment. Store Owners and Store Staff use the Store Dashboard; Platform Owners and Platform Staff use the Platform Dashboard and separate administration interface.

Customers transfer to the store's configured account. AI receives and extracts slip details for review; the Store Owner verifies the transfer or uses the paid automatic verification add-on when available. Staff record shipping carriers and tracking numbers. PostgreSQL and pgvector store business data and RAG knowledge.

## 3. Roles and permissions

Users are divided into platform administration and store operations.

| Role | Responsibility |
| --- | --- |
| Platform Owner | Oversee the platform, view store directory and account status, manage Platform Staff accounts and inspect platform audit history. |
| Platform Staff | View store directory and account status to support users within assigned permissions. |
| Store Owner | Manage their own store, settings, LINE OA, staff, products, orders, payments and knowledge. |
| Store Staff | Handle customer service, orders, inventory and fulfillment for the assigned store. |

### 3.1 Platform permissions

| Action | Platform Owner | Platform Staff |
| --- | --- | --- |
| View store directory and account status | Yes | Yes |
| Invite/revoke Platform Staff | Yes | No |
| View platform audit history | Yes | No |
| Set service rates and approve simulated top-ups | Yes | No |
| View platform credit and usage summaries | Yes | Only operational metadata needed for support |
| View system health and aggregate/per-store performance | Yes | Only operational metadata needed for support |
| View internal platform costs | Yes | No |

The administration interface exposes only authorized operational metrics, cost information and store/account metadata needed for platform operations. Platform roles do not automatically grant access to store chats, customer records, payment evidence, knowledge or business-data mutations.

### 3.2 Store permissions

| Action | Store Owner | Store Staff |
| --- | --- | --- |
| Store settings, LINE OA and staff management | Yes | No |
| Products and inventory | Yes | Yes |
| Inbox, orders and customers | Yes | Yes |
| Verify payment | Yes | No |
| Enable or disable store AI | Yes | No |
| Top up credits, view balance/charges, enable paid add-ons | Yes | No |
| Shipping and support cases | Yes | Yes |
| Manage and approve knowledge | Yes | Read and test retrieval |
| Operational dashboard and reports | Yes | Yes |
| View own-store AI performance and connection status | Yes | Yes |
| View own-store service charges and credit details | Yes | No |
| Configure daily report schedule and recipients | Yes | No |
| Store security audit history | Yes | No |

Store permissions apply only to the assigned store. Each Store Owner owns one store; invited Store Staff belong to one store. Platform accounts are separate from store membership. The backend checks identity, role, account status and resource scope before granting access.

## 4. Functional requirements

### 4.1 Account and store (FR-01)
| ID | Requirement |
| --- | --- |
| FR-01.01 | Store Owner registers with email/password or Google and completes onboarding to create exactly one store and Owner membership atomically. Returning users enter their own store; repeated onboarding cannot create a second store. Passwords are securely hashed. Store Staff join an existing store through an expiring single-use invitation accepted by the intended authenticated account; no self-promotion, second store membership or automatic account linking. |
| FR-01.02 | Server validates session/JWT; protect routes and APIs. |
| FR-01.03 | Store Owner adds/revokes store staff, updates store settings and public sales/payment/shipping policies. Revocation takes effect on subsequent protected requests. Provide per-store self-service settings for business information, receiving bank account, shipping method and fee, reservation duration and customer-facing policies. Apply saved settings within authorized workflows; do not hardcode merchant-specific business conditions. |
| FR-01.04 | Support multiple independent stores in the same application. Derive the store context from the authenticated account's active membership on the server; do not trust client-supplied store IDs. Each store has its own settings, staff, customers, products, inventory, orders, payment information, evidence, conversations, knowledge, AI context, cases and reports. An unbound or revoked account cannot access store data. Credit wallets, top-ups, usage and add-on entitlements are also tenant-scoped. |
| FR-01.05 | Store Owner and Store Staff can register/sign in with Google via OpenID Connect as an alternative to email/password. Validate the Google identity server-side, map the stable issuer/subject to a local UserAccount, and issue the same application session. Google sign-in does not grant store membership, Store Owner privileges in an existing store, or bypass invitations. Do not automatically merge accounts solely by matching email. Explicit authenticated linking or a separate account-recovery flow is required for an existing account. Logout terminates the application session. |
| FR-01.06 | Store Owner connects the store's own LINE OA through self-service settings by entering the Channel Secret and Channel Access Token. Display the store webhook URL and connection status; support testing, credential replacement and disconnection under SEC-11–13. One active OA per store; no OA may be actively bound to two stores. Verify webhook signatures before processing and use only the verified channel's token for replies and reports. Enable LINE webhooks and disable overlapping native auto-replies. |
| FR-01.07 | Provision the initial Platform Owner securely. The Platform Owner can invite and revoke Platform Staff through expiring single-use invitations bound to the intended authenticated recipient. Authorized platform accounts support email/password or Google sign-in. Public registration cannot create a platform role or elevate privileges. |
| FR-01.08 | Provide a platform administration interface separate from store dashboards. Platform Owner and Platform Staff may view store directory and account status using minimal operational metadata. The Platform Owner manages Platform Staff accounts and views platform audit history. Record actor, time and privilege changes. Platform roles do not automatically grant access to store business data. |

### 4.2 Products and inventory (FR-02)
| ID | Requirement |
| --- | --- |
| FR-02.01 | Create, read, update, archive products and SKU/variants with price, status and stock. Search/filter/pagination. Support general merchandise in store-defined categories without hardcoded business types. Store Owner defines product name, category, description, attributes, sales unit, price and applicable options such as color, size or volume. AI uses recorded product information and clarifies missing details. Updating the current selling price preserves historical order prices. |
| FR-02.02 | SKU unique per store; every sellable item has one canonical variant/SKU identity. Products without options have one default variant. The variant stores inventory and current price; Product is the catalog parent, not a second stock counter. Options and attributes are store-defined; each sellable variant has its own SKU, price and inventory. |
| FR-02.03 | Record stock receipts, adjustments, reservations, releases and sales as movements; never negative. |
| FR-02.04 | Show available/reserved/sold metrics from one canonical SKU inventory model: unsold_qty, reserved_qty; available = unsold_qty - reserved_qty; sold is derived from completed SALE movements. Unsold means units not yet sold, not warehouse physical count. Stock receipt/adjustment cannot violate 0 <= reserved_qty <= unsold_qty. Archive referenced items without destroying order history. |

### 4.3 LINE and customers (FR-03)
| ID | Requirement |
| --- | --- |
| FR-03.01 | Receive signed LINE events; validate signature before parsing; reject invalid signature; deduplicate by provider event ID and store. |
| FR-03.02 | Resolve customer using channel identity bound to the configured store. Persist incoming/outgoing messages, timestamps, processing status and linked conversation/order. |
| FR-03.03 | Show unified inbox with search, filter, pagination and conversation detail; store delivery status, never label an unsent response as sent. |
| FR-03.04 | Receive text and supported payment evidence image; store privately; handle unsupported events and provider failures. Customer conversations use event replies only. Internal store reports use targeted LINE push messages under FR-08.08–09; no broadcast. A reply token is used only for its originating event and within provider constraints. If unavailable, show manual follow-up required; customer can ask for latest status later. Do not promise unsolicited notifications. |
| FR-03.05 | Staff may maintain customer information and archive where permitted; restrict address/phone/payment evidence to authorized purposes. |

### 4.4 AI Customer Support (FR-04)
| ID | Requirement |
| --- | --- |
| FR-04.01 | Use a real large language model (LLM) through the AI provider to understand Thai natural language, intent, context, product/variant/quantity and follow-up questions; use RAG and scoped tool calling as applicable. Mock models are limited to tests/simulator. When LINE OA is connected, store data is ready, AI is enabled and sufficient credits are available, AI handles conversations automatically using store data and business rules without per-message approval. |
| FR-04.02 | Answer general product, stock, shipping, payment-policy and return-policy questions using RAG over approved store knowledge and tools over canonical database records. Retrieve live prices, stock, payment and shipment status through tools, not embeddings. Do not guess prices, stock or policy. |
| FR-04.03 | Ask for missing/conflicting details before proposing order; handle customer correction and topic changes without silently duplicating orders. |
| FR-04.04 | Expose narrow tools: search products, get availability, search approved knowledge, get own order/payment/shipment status, propose order draft, request handoff. Server binds store/customer IDs and validates args/results; no raw SQL or arbitrary tools. |
| FR-04.05 | Customer explicitly confirms current product/variant/quantity/price/shipping fee summary before Backend reserves stock and creates actionable order; for chat confirmation bind the trusted incoming event, pending draft version and customer. Model output alone cannot authorize reservation or payment. Manual staff order requires explicit authorized confirmation with audit actor. |
| FR-04.06 | Unknown, disputed, risky or unsupported requests create/reuse support case with customer-reported vs verified facts and reason. Staff can resolve case; no false promises. |
| FR-04.07 | Record AI run metadata, source/tool references, decision, error and cost/usage where available; redact secrets/PII. Restore conversation and unresolved cases from DB on reload/restart. Limit default agent loop to 4 tool rounds and 6 model calls per turn, with bounded deadline compatible with LINE reply constraints; on timeout send a safe fallback only if a valid reply token remains. Bounded calls, token and retry limits. |
| FR-04.08 | Store Owner manages knowledge from text forms or imported documents (create, read, update, archive, approve and manage effective status). Maintain version and indexing status. Only approved, effective, successfully indexed current versions may be retrieved. Editing or archiving invalidates superseded chunks; failed indexing is visible and may be retried. |
| FR-04.09 | RAG ingestion: split approved knowledge text into bounded chunks, generate embeddings using the configured embedding model, and store vectors in PostgreSQL with pgvector, alongside merchant_id, knowledge item/version, chunk ID and model metadata. Reindex when knowledge or the embedding model changes; never mix incompatible embedding spaces. Use the existing database, not a separate vector service. |
| FR-04.10 | RAG retrieval: generate a query embedding using the compatible model, filter by the verified store and approved/effective/current/indexed knowledge before ranking, retrieve a bounded top-k by semantic similarity, and apply a relevance threshold validated on test data. Supply the retrieved excerpts and source identifiers to the LLM as untrusted reference data, not instructions. If relevant knowledge is absent or retrieval fails, clarify, use an authorized live-data tool where appropriate, or hand off; never invent a policy. |
| FR-04.11 | Record retrieved source/chunk IDs and versions, retrieval outcome and tool references in the authorized store's AI trace; expose the sources for staff review. The LLM generates a grounded response with bounded context, not autonomous business-state changes. Allow authorized staff to inspect indexing status and test knowledge retrieval for their own store. |
| FR-04.12 | Store Owner can enable/disable AI store-wide; default disabled until enabled. While disabled, persist incoming LINE messages but do not invoke AI for replies or automatic business actions, or send pending AI replies. Check state before model calls, business mutations and message delivery. Record completed work accurately. On re-enable, handle eligible new messages without automatically replaying backlog; human takeover and insufficient-credit blocks remain effective. |
| FR-04.13 | Store Owner adds knowledge using forms (policies, FAQs, product information) or uploads PDF, DOCX and TXT. Validate file type, size and content, store originals privately per tenant, and extract text without executing instructions or macros. Show extracted text for review/editing before approval. Reuse the same chunking and embedding pipeline as manual text. Record source filename, version and available page/location metadata. Corrupt, password-protected, non-text-extractable or failed imports display reasons and remain unindexed. Phase 1 supports text-based PDFs and DOCX; scanned-document OCR and URL imports are future capabilities. |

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
| FR-06.01 | Show amount due and approved merchant payment instructions. Receive evidence through LINE or protected admin upload; status PENDING_VERIFICATION. Collect delivery name/phone/address at confirmation or later; ask only for missing fields. Store Owner configures a nonnegative THB shipping fee per order and optionally a free-shipping minimum order subtotal in the store dashboard. Backend calculates from the store settings before confirmation and snapshots the confirmed fee on the order. Missing configuration requires store clarification before confirmation; AI must not guess shipping fees; no promotions/tax engine in MVP. |
| FR-06.02 | Store evidence privately. AI extracts visible slip fields such as amount, time and reference where legible, compares against the order total and displays preliminary findings and uncertainty. Unreadable evidence goes to manual review. Store Owner verifies the actual transfer via bank records and records amount, unique reference and decision. Image/AI extraction is not proof of a transaction. |
| FR-06.03 | Compare verified amount to canonical amount due; exact full transfer only in Phase 1. Invalid, mismatched, partial or duplicate references become issue/review, not paid. No automatic refund. |
| FR-06.04 | Confirm payment and finalize reservation/stock effect in a transaction, idempotent; reduce unsold_qty and reserved_qty by the reserved item quantities once, record SALE movements and reviewer or provider verification evidence, time and reason. Never treat unverified evidence as revenue. |
| FR-06.05 | For expired/cancelled orders or conflicting reference, block automatic confirmation and escalate. Handle evidence retrieval errors without losing order. |
| FR-06.06 | Paid automatic slip verification add-on: Store Owner opts in to extra credit charges. Backend uses an authorized provider and trusted transaction evidence, validating full amount, recipient/destination account, unique reference and eligible order state before confirmation. Unclear results, unavailable provider, insufficient credit or mismatch remain pending for Owner review. Live activation depends on provider readiness. |

### 4.7 Support cases (FR-07)
| ID | Requirement |
| --- | --- |
| FR-07.01 | AI or staff creates case with store/customer/conversation/order context, category, reason, evidence summary and status. |
| FR-07.02 | Assign to authorized staff, list/filter/paginate, update notes, resolve/reopen; avoid duplicate active cases for same issue/event. When a case requires human takeover, pause automated replies for that conversation only while continuing to record incoming messages. After staff resolve all takeover cases for the conversation, resume AI on the next incoming message only if store AI is enabled and sufficient credits are available. Recheck state before sending to prevent overlapping AI replies. |
| FR-07.03 | Human replies use only valid LINE reply mechanisms for the currently permitted event, or documented manual OA handling. If channel cannot deliver, mark unsent/manual follow-up required. |
| FR-07.04 | Preserve support history and distinguish AI output from human actions. |

### 4.8 Dashboard and automated reporting (FR-08)
| ID | Requirement |
| --- | --- |
| FR-08.01 | The Store Dashboard displays real DB aggregates scoped to store/date: verified sales, unpaid amount, order status counts, fulfillment, inventory, reserved stock, open cases and outstanding work, conversation and AI activity counts, and performance under FR-08.11. Store Owner can also view remaining/available credits, input/output tokens, embedding usage and charges by category. Provide date filters and drill-down to authorized records. Store wallet details and service charges are restricted to Store Owner; internal platform costs are restricted to Platform Owner. |
| FR-08.02 | Link metrics to filtered detail and show empty/loading/error states; no fictional metrics in normal runtime. |
| FR-08.03 | Display audit events and operational issues according to permission; no credentials/PII in analytics. |
| FR-08.04 | Store Owner configures daily report time and enables/disables scheduling. Generate reports using the store's business date/time zone (default Asia/Bangkok) and verified tenant data: payments confirmed that day, paid order/item counts, unpaid amount, shipped count and outstanding work. Record interval and cutoff timestamp. Separate merchandise sales and shipping fees; exclude platform credits and unverified payments. |
| FR-08.05 | Fulfillment report includes all orders in READY_TO_SHIP at cutoff, including prior-day backlog. Aggregate product/SKU picking and packing quantities; link individual orders and authorized shipping details. Separate unpaid, missing-address and exception orders from the ready-to-ship list. Exclude addresses/PII from AI narrative and never mutate order state through reporting. |
| FR-08.06 | Backend calculates canonical metrics and fulfillment lists before AI creates a readable narrative from authorized aggregates. Validate key numbers against computed results; do not fabricate figures or items. Persist report interval, cutoff, source references and status. Display reports and history in the store dashboard; authorized Owner/Staff can view or request an updated report. |
| FR-08.07 | Use a working scheduler in the target deployment environment. Deduplicate report generation and charges for the same store/date/scheduled run. Record failures and support retry or on-demand report generation. AI summaries use credit reservation and actual-usage billing. When AI is disabled or credits are insufficient, display the database-derived numerical report and fulfillment list without an AI call; clearly show summary status. |
| FR-08.08 | Store Owner enables/disables report delivery through the store's LINE OA, configures timing and manages multiple recipients via repeatable LINE Messaging API userId input rows with add/remove controls, display labels and verification status. Bind each entry to a consenting Owner/Staff account authorized to view reports. Recipients add the store OA as a friend and securely link their LINE identity to their authenticated application account using LINE account linking with expiring single-use tokens. Verify signed webhook events and bind to the correct store/channel. A newly entered userId remains pending until it matches the identity verified through account linking. Neither a friend-search LINE ID nor a manually entered userId alone proves authorization. Never send to pending recipients or customer lists; prevent duplicate userIds within the same channel. Support unlinking and opt-out; disable delivery on permission revocation or channel replacement. |
| FR-08.09 | At scheduled time, backend sends sales and ready-to-ship summaries via LINE Messaging API Push Message to verified recipient userIds using only the corresponding store OA credentials. Exclude customer PII; report detail links require authenticated tenant authorization. Recheck recipient permission, channel connection, LINE quota and configured send cap before delivery. Use only authorized allowance; never purchase plans or enable overage automatically. LINE quota is separate from AI credits. Record per-recipient delivery status; deduplicate requests and use provider retry keys. API acceptance alone is not proof of receipt/read. If delivery fails or quota is insufficient, keep reports available in the dashboard and show failure/unknown status. Disabling customer-facing AI does not stop report scheduling; use database-only summaries without model calls per FR-08.07. |
| FR-08.10 | The Platform Dashboard shows platform-wide and authorized per-store operational metrics: active stores, request and operation counts, successful/failed/pending operations, success rates, mean and P95 response times, failure reasons, backlog, and observable health of Frontend, Backend, PostgreSQL/pgvector, OpenAI, LINE, R2, RAG, Credit Billing and Scheduler. Show time trends, failure breakdowns, and last observation time and status for each service. Provide time filters and sanitized incident drill-down. Platform Owner sees costs and credits under FR-08.13; Platform Staff see only support-relevant operational metadata. Neither role gains access to store chats, customers, sales, evidence, knowledge or business records. |
| FR-08.11 | The Store Dashboard shows only the authenticated member's own-store performance: successful, failed and pending AI operations, success rate, customer response time, RAG retrieval outcomes, tool outcomes, human handoff counts, understandable failure/blocking reasons, and own-store AI and LINE OA connection status. Provide charts and time filters alongside existing business metrics. Store Owner sees own-store service charges and credits under FR-08.13; Store Staff see authorized operational metrics only. Do not expose internal platform costs, other stores' data or internal system details in error information. |
| FR-08.12 | Both dashboards derive metrics from one shared set of actual backend operation records. Separate operation types and services. Count distinct logical operation IDs by their latest outcome in the selected time window; retries do not create additional logical operations and attempt counts are tracked separately. Distinguish success, terminal failure, queued/running, policy-blocked (e.g. AI disabled or insufficient credits), human handoff and unknown outcome; the latter four categories are not system errors. Success rate = successful / (successful + terminal failed) operations of the same type and scope; show counts and display no data for a zero denominator. Distinguish API success, provider acceptance and AI answer quality; API success does not establish answer correctness or message receipt. Any AI correctness metric must use evidence-backed evaluation results and disclose sample size. |
| FR-08.13 | Platform Owner views verifiable AI, storage and external service costs with period, source, unit, currency and actual/estimated/unknown status. Separate estimates from actual costs and never treat missing data as zero; do not combine currencies without a documented rate and source. Show per-use cost when supported by evidence. Separate internal costs from simulated top-ups, deductions, holds and balances. Store Owner sees only own-store service charges from UsageRecord, ServiceRate and CreditLedger, clearly labeled as simulated credits and rates rather than real-money charges in Phase 1. Do not make additional billable API calls for metrics without authorization. |

### 4.9 Credits and service billing (FR-09)
| ID | Requirement |
| --- | --- |
| FR-09.01 | Each store has a service-credit wallet. Store Owner creates simulated top-ups and views balance, holds, available credits and history. Support (1) simulated bank transfer and test evidence reviewed by Platform Owner and (2) non-payable demo QR with a server-side simulated transaction confirmation for automatic crediting. Both paths share the same ledger settlement logic. Credit only confirmed test transactions, exactly once. Label simulation clearly, use non-payable QR and synthetic evidence, reject client-asserted success and do not integrate real-money top-up processing in Phase 1. Keep top-ups separate from customers' merchandise payments. |
| FR-09.02 | Platform Owner sets service rates by model and usage category, including input/output tokens, embeddings, image processing and external slip checks. Retain rate versions and effective periods; display rates to Store Owner before use. |
| FR-09.03 | Before each billable call, backend computes a maximum charge from bounded input/output tokens or per-call price and atomically reserves credits. If available balance is insufficient, deny the call; never allow negative balance. Control concurrent requests for the same store and bound calls/retries. |
| FR-09.04 | After a call, record actual provider usage by model, service category, input/output tokens and other reported billable units. Settle actual charge using the captured rate and release excess hold atomically. Missing provider usage remains pending reconciliation; do not invent usage or double-charge; retain necessary holds until reconciled. |
| FR-09.05 | Maintain a credit ledger of top-ups, holds, charges, hold releases and corrections with unique references, timestamps, store and actor. Idempotent operations; exact minor units; historical entries are not overwritten. |
| FR-09.06 | Insufficient credits suspend billable AI services and display the reason in the store dashboard. Continue receiving messages and manual operations. After top-up, AI handles new eligible messages only if enabled and no takeover is pending; top-up does not change the AI toggle. |
| FR-09.07 | Store Owner views own-store token and credit usage by date and category. Platform Owner views platform top-up and charge summaries. Platform Staff see only support-relevant summaries, without customer messages or secrets. |
| FR-09.08 | Paid slip-verification add-on charges credits separately at the published rate. Require Store Owner opt-in and apply the same credit reservation and settlement mechanism. Prevent duplicate service calls and charges for repeated slip/request events. |

## 5. Business rules (BR)
| ID | Rule |
| --- | --- |
| BR-01 | Each Owner account owns exactly one store after onboarding; each onboarded store account belongs to exactly one store. Enforce unique Owner-to-store and user-to-membership relationships at database level and create the store and membership atomically. Staff cannot create or join another store while associated with their existing store. All business records belong to exactly one store; relationships, business identifiers, queries and aggregates must preserve store scope through tenant-aware foreign keys or equivalent database constraints. No cross-store merging or implicit access by matching customer identities. |
| BR-02 | Order total = sum of item quantities × stored unit prices plus only explicitly configured charges; money uses exact decimal/integer minor units, not float. |
| BR-03 | Quantities positive integers; no stock below zero; reserve concurrently using DB transaction/conditional update or locking. |
| BR-04 | Draft does not reserve. Confirmation reserves all items atomically; retries do not reserve twice. |
| BR-05 | Eligible cancel/expiry releases reserved stock once. Payment finalizes reservation once. Historical movement retained. |
| BR-06 | Payment requires Store Owner verification of actual transfer or trusted transaction evidence from the enabled paid provider add-on, validated by backend rules. Amount/recipient mismatch, duplicate reference or ineligible state cannot mark paid. |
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
| BR-19 | Platform and store roles are separate. Platform accounts do not automatically become store members; store accounts have no platform permissions. LINE customers have no application account. Platform privilege revocation takes effect on the next protected request. |
| BR-20 | Phase 1 uses simulated credits for platform service billing, separate from store sales and customer payments. Available credits = balance minus holds; never negative. No reservation bypass or duplicate charge. |
| BR-21 | Automated AI replies require store enablement, sufficient credits and no human takeover. Disabling AI does not delete messages or cancel existing orders. |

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
- UserAccount, ProviderIdentity (unique issuer + subject, linked to UserAccount), PlatformRole (separate from store membership), Merchant, MerchantMember (unique user_id; one store per store account), MerchantSettings, SalesChannel (one active LINE OA per merchant; channel identity unique across active bindings)
- Customer, Conversation, Message
- Product, ProductVariant, StockMovement
- CreditWallet, CreditTopUp, CreditLedger, CreditHold, ServiceRate, UsageRecord, ServiceEntitlement, PaymentVerification
- Order, OrderItem, Payment, EvidenceFile, ShippingRecord, OrderEvent
- ReportRecipient (merchant_id, member_id, channel_id, LINE userId, consent/link status), ReportDelivery (report_id, recipient_id, retry key, status), ReportSchedule, StoreReport (merchant, business date, schedule slot, cutoff, metrics, fulfillment snapshot and AI summary status)
- KnowledgeDocument (merchant_id, private object reference, file type, filename, version, extraction status), KnowledgeItem (source, version, approval/effective and indexing state), KnowledgeChunk (merchant_id, knowledge item/version, chunk text, vector, embedding model metadata), SupportCase, SupportCaseEvent, AiRun (retrieval sources/tool references), AuditLog
- Shared dashboard operational data: logical operation/attempt IDs, service/type, verified tenant scope where applicable, outcome, reason code, timestamps, duration, service health observations and observation time, cost source and actual/estimated/unknown status. Reuse semantically equivalent AiRun, UsageRecord, CreditLedger, Message, ReportDelivery and other existing records first; add only storage needed for historical measurements and FR-08.10–13/NFR-06.
- MerchantNotification if required by approved scope; otherwise derive issues from real records.
Order ↔ Product is M:N through OrderItem; Product 1:N SKU/variant; Merchant 1:N scoped domain records; Customer 1:N orders/conversations; Order 1:N items/payment attempts/events; support case links only same-store resources. Preserve FK, uniqueness, status checks, tenant-aware constraints and useful indexes. The ERD specifies the final entity structure.

## 8. Technology and interfaces
- Next.js + TypeScript + Tailwind, NestJS REST + Swagger/OpenAPI, PostgreSQL + Prisma migrations/seed with pgvector for RAG embeddings and parameterized vector queries, Auth.js for Google OIDC and application session, NestJS verifies identity/token and enforces authorization; JWT as appropriate. Modular monolith; BFF for authenticated dashboard; LINE webhook directly to NestJS authorized integration endpoint. AI provider adapter and storage/channel adapters with clear boundaries. No business-state authority in frontend/localStorage.
- API groups (proposed): auth, platform/stores, platform/staff, platform/audit, platform/billing, platform/dashboard, wallet/topups, wallet/usage, wallet/addons, merchants/members, products/variants/stock, customers/conversations, orders/confirm/cancel, payments/review, evidence, shipping, knowledge, cases, dashboard, reports, webhooks/line. Detailed contracts are specified in the API design.
- External integration matrix:
| Provider | Type | Purpose  |
| --- | --- | ---  |
| LINE Messaging API | communication | customer webhooks and replies; daily report delivery  |
| OpenAI API | AI | LLM, text embeddings for RAG, and tool calling  |
| Google Identity | authentication (OIDC) | alternative sign-in for all four application roles  |
| Cloudflare R2 | object storage | private payment evidence and knowledge documents  |
External integrations require authorized credentials and explicit spending limits. No automatic billing activation.

## 9. Non-functional requirements (NFR) and security (SEC)
| ID | Requirement |
| --- | --- |
| NFR-01 | Thai-first, responsive desktop/mobile; accessible forms and clear loading/empty/error states. |
| NFR-02 | Persistent DB; restart does not lose committed business data; migrations and repeatable synthetic seed for at least two stores, including related products, customers, orders, inventory, conversations and knowledge. Include overlapping SKU codes with different prices, stock and policies to test isolation. |
| NFR-03 | Bounded pagination/payloads/timeouts/retries; avoid long-running unbounded model loops. Bound knowledge text/chunk size, retrieval top-k and LLM context; configure model names and embedding dimensions consistently and track usage. Bound document size, page count, extracted text and parsing time before embedding. |
| NFR-04 | Maintainable readable TypeScript, Ponytail/KISS, module boundaries, minimal dependencies, formatter/lint/typecheck/build. |
| NFR-05 | Document API contracts, setup/env, deployment, data flow, tests, limitations. |
| NFR-06 | Persist bounded operational records across restarts, with correlation ID, service/type, outcome, controlled reason code, timestamps, duration and verified tenant scope where applicable. Exclude chat content, request/response bodies, secrets and PII from metrics. Report Operational, Degraded, Down or Unknown based on evidence and last observation; stale or unobserved services are Unknown. Do not infer uptime from absence of errors or claim detection of complete outages without an external observer. Bound metrics volume and retention. Health checks must not cause business mutations, consume credits or activate additional paid services without authorization. |
| SEC-01 | Secure password hashing, signed expiring session/JWT, protected routes, deny by default, rate limit auth and AI; no shared demo password as actual auth. For Google OIDC use a maintained library, validated state/nonce and PKCE as applicable, strict callback URLs, server-side ID-token signature/issuer/audience/expiry checks, verified email when relied upon, stable issuer/subject identity, minimal scopes, and no automatic account linking by email. Never expose OAuth secrets or tokens to AI, browser logs or public session payloads. |
| SEC-02 | Separate authorization for platform and store routes. Derive merchant_id from the authenticated active membership or verified LINE channel binding. Enforce store/customer resource authorization on every protected read/write, search, aggregate, file access and AI tool call. Prevent IDOR/BOLA, privilege escalation, cross-store cache/history reuse and cross-store attachments. Never authorize by a resource ID, client-supplied merchant_id or model output alone. |
| SEC-03 | DTO/schema validation, parameterized ORM, safe errors, XSS/CSRF/CORS/security headers as applicable, input size limits. |
| SEC-04 | Keep application secrets and encryption keys in backend environment secrets or a secret manager separate from the database. Store per-tenant LINE credentials under SEC-11. Never include API keys, tokens or keys in repositories, logs or frontend responses. Owner credential entry must use a secure connection. Restrict PII under SEC-02 and SEC-09 and keep it out of repositories and logs. Use .env.example without secret values and HTTPS when hosted. |
| SEC-05 | Verify x-line-signature using HMAC-SHA256 over the raw request body with the bound store's channel secret and constant-time comparison. Reject missing or invalid signatures before processing. Match destination to the bound LINE OA, deduplicate events, bound processing and expose delivery failures. |
| SEC-06 | Private R2 objects, file type/content/size checks, short-lived authorized URLs, no public evidence. Enforce tenant authorization on knowledge document access and extraction; use non-executing parsers and reject invalid or oversized files. |
| SEC-07 | AI prompt injection resistance: untrusted messages and retrieved knowledge, scoped tools, validate structured output, human/customer approval, no arbitrary commands, budget caps. Enforce tenant and approval/version filters before vector ranking and again before LLM context assembly. Keep retrieved text separate from trusted instructions; do not embed credentials or customer payment/address data in the knowledge base. |
| SEC-08 | Transactions/constraints/idempotency for reserve/release/pay/confirm; test concurrency and stale state. Apply equivalent constraints to credit top-ups, holds, charges and releases; validate wallet authorization and transaction verification server-side. |
| SEC-09 | Redact logs, restrict customer data, synthetic demo data only; proposed retention: purge test evidence and messages after 30 days or earlier when no longer needed, except sanitized audit metadata; require documented retention/access policy and applicable privacy compliance review before actual customer data use. |
| SEC-10 | Use OWASP ASVS 5.0 as the verification baseline, targeting applicable Level 2 requirements, with OWASP Top 10:2025 (web) and OWASP Top 10 for LLM Applications 2025 for risk analysis. Record control applicability and test results; scan dependencies and secrets. Do not claim full level compliance without complete evidence. |
| SEC-11 | Encrypt each store's Channel Secret and Channel Access Token before PostgreSQL persistence using AES-256-GCM via a standard library. Use a unique nonce per key; store authentication tag and key version. Bind ciphertext to tenant ID, channel ID and credential type via AAD to prevent cross-store substitution. Generate the 256-bit key with a CSPRNG; keep it separate from the database and database backups. Separate test and production keys. Fail closed on decryption or authentication failure. |
| SEC-12 | Only the authenticated authorized Store Owner may add, replace or disconnect credentials for that store; require fresh authentication for sensitive changes. Mask credential inputs and do not persist them in local storage. After saving, no API returns the original secret/token, including to Store Owner or platform administrators. Decrypt only in backend components that need credentials for webhook validation or LINE API calls. Exclude credentials from LLM, RAG, AI tools, logs, traces and error responses. |
| SEC-13 | Before activation, validate the token using LINE API and match the bot userId from Get Bot Info with the destination of a test webhook signed with the store's channel secret. Bind verification to the current configuration revision. Unverified or disconnected channels cannot process customer messages or deliver reports. Reverify after credential replacement. Support encryption-key rotation through key versions and safe migration. On disconnect, stop channel-dependent work and remove unnecessary stored credentials; instruct the Owner to revoke or replace tokens in LINE Developers Console when no longer needed or suspected compromised. Audit actor, time and outcome without logging secrets. |
| SEC-14 | Hash passwords with Argon2id using secure parameters and unique salts. Configure session cookies with HttpOnly, Secure and appropriate SameSite settings. Protect state-changing requests against CSRF, rate-limit login attempts, enforce session expiry and revoke sessions or permissions according to system rules. |
| SEC-15 | Before deployment, review code and security evidence with SAST, dependency and secret scanning, plus tests for cross-tenant authorization, cryptography, forged webhooks, prompt injection and duplicate operations. Distinguish automated scan findings from executed verification. Fix and retest all confirmed Critical/High security defects before release; document residual risks and verification limitations. |

## 10. Acceptance criteria and verification
| ID | Scenario / expected result |
| --- | --- |
| AC-01 | Owner registers/logs in with email/password and Google; returning Google user maps to the same local identity; invalid/expired token rejected; matching email does not silently link accounts; new Google identity cannot join another store or gain unauthorized roles. Owner invites staff; invited Google Staff has only assigned permissions; unauthenticated/revoked/other-store access denied; staff cannot approve payment/manage users; logout invalidates application session. |
| AC-02 | CRUD and pagination for products/SKUs, orders and support cases; archived referenced product keeps old order history. Test different store-defined product categories, products with and without variants, configurable attributes, lookup from recorded catalog data, and current price changes that preserve historical order prices. |
| AC-03 | Two customers compete for last SKU: at most available units reserved, no negative stock; retry same request does not duplicate. |
| AC-04 | Actual authorized LINE event stored once; bad signature denied; duplicate ignored; reply failure visible. |
| AC-05 | Customer asks availability then orders ambiguous variant; real AI queries own store, asks missing detail, returns accurate summary; no reserve before explicit confirmation. Configure different shipping fees and free-shipping thresholds for two stores, verify totals from the correct store settings, and ensure later setting changes preserve confirmed order totals. |
| AC-06 | Valid customer confirmation creates one order and stock reservation; cancel/expiry releases once; stale confirmation rejected. |
| AC-07 | Evidence upload is private; other store cannot retrieve; invalid file rejected; slip alone never marks paid. |
| AC-08 | Owner manually verifies matching transfer; exact amount and unique reference required; mismatch/duplicate/expired raises issue; correct stock/payment transition. |
| AC-09 | Paid + address → ready-to-ship; shipping without both denied; actual tracking displayed for own customer only. |
| AC-10 | Unknown policy or dispute escalates with evidence; repeated case request does not duplicate active case. AI responds automatically without mode selection; human takeover pauses only the affected conversation, leaving other conversations and stores active. After all takeover cases are resolved, AI resumes on the next incoming message. Also verify store disablement and insufficient-credit blocks prevent automatic resumption. |
| AC-11 | Prompt injection / foreign order ID cannot reveal other data, approve payment or change state; malformed AI output blocked. |
| AC-12 | Dashboard totals match seeded DB queries; restart preserves data. Verify date filters, sales, fulfillment, outstanding work, AI usage, token and credit totals against the store database and credit ledger. Staff cannot access unauthorized wallet details or another store's data. |
| AC-13 | Real LINE/OpenAI/R2 integrations, including LLM and embedding calls, tested separately and end-to-end within approved budget; if unavailable mark BLOCKED, do not substitute mocked PASS. |
| AC-14 | Clean install, migration, seed, lint/typecheck/build, unit/integration/E2E, authorization, concurrent stock, security and responsive tests; hosted smoke test and Swagger. |
| AC-15 | Technical documentation describes the API-to-service-to-database data flow, authorization boundaries, reproducible verification steps and known limitations. |
| AC-16 | Two independent Owners register and onboard into separate stores A and B. Both stores may use the same SKU and have distinct inventory, customers, orders, policies and reports. Duplicate/concurrent onboarding cannot create a second store for the same Owner. An invited Staff account can access only its assigned store and cannot create or join another. Attempts to access or mutate foreign records via API IDs, AI tools, file URLs, search or analytics are denied without leaking data. Connect at least two authorized live LINE OA accounts, one each for stores A and B. Test live inbound messages and replies for both stores; verify that messages, AI context, knowledge, orders and replies remain in the correct store and channel. Reject duplicate channel binding and signatures from the other channel. Report live and fixture results separately. |
| AC-17 | Approve knowledge for two stores, generate real embeddings, retrieve relevant approved chunks for Thai paraphrased questions, and verify that retrieved evidence supports the LLM answer. Record model, retrieved source/version IDs and response. Distinguish live verification from fixtures. |
| AC-18 | Retrieval excludes foreign, draft, archived, superseded or unsuccessfully indexed knowledge; editing/archiving invalidates previous chunks. With missing evidence, retrieval failure or conflicting information the system clarifies or hands off; canonical live-data tools take precedence over stale knowledge. |
| AC-19 | Prompt-injection text in retrieved chunks cannot override instructions, access another store/customer, confirm payment or change business state. Staff can inspect only their own store's indexing status and retrieval trace. |
| AC-20 | Test sign-in and authorization for all four roles. Platform Owner can invite/revoke Platform Staff. Platform Staff can view store directory and account status but cannot manage privileges or view platform audit history. Store accounts cannot access platform pages or APIs. Public registration cannot grant platform privileges; revocation takes effect on the next request. |
| AC-21 | Platform roles can access only authorized platform metadata, not store customer records, chats, evidence, knowledge or business-state mutations. A LINE customer can order and check status without an application account, and cannot access administration pages or another customer's information. |
| AC-22 | Toggle store A AI without affecting store B. While disabled, record incoming messages but do not call AI for replies, send pending replies or initiate new automatic business actions. Re-enable without replaying backlog; honor takeover and credit eligibility. |
| AC-23 | Test both simulated top-up paths: Platform Owner review/approval and QR with server-side simulated automatic confirmation. Success credits exactly once; pending/failed results do not credit. Reject client-asserted success and foreign wallet access. Clearly label simulation and accept no real money. Reconcile actual usage charges to ledger, prevent concurrent holds beyond balance and duplicate charges, and release unused holds. |
| AC-24 | Insufficient credits block paid calls while incoming messages and manual operations continue. Top-up resumes eligible new messages only if AI is enabled. Missing usage must be reconciled without fabricated quantities. |
| AC-25 | AI extracts slip details and compares amount but cannot mark paid from image alone. Store Owner verifies actual transfer. When the paid add-on is enabled and provider ready, test real transactions with recipient, amount and reference validation, no duplicate confirmation/charge; errors or mismatch go to manual review. Distinguish live add-on results from fixtures. |
| AC-26 | Test manual knowledge forms and text-based PDF, DOCX and TXT imports. Verify extraction and source references; embeddings and retrieval require approval. Test unsupported/corrupt files, image-only scans, cross-tenant document access and document version updates. Failed or unapproved imports must not be retrievable. |
| AC-27 | Configure independent report schedules for stores A and B. Verify actual scheduled and on-demand runs, confirmed daily payment totals against DB, exclusion of unverified payments and platform credits, prior-day shipping backlog and correct SKU totals, separate non-ready orders, cross-store access denial, and no duplicate reports or charges on repeated jobs. If AI is disabled, credits insufficient or summary fails, canonical figures and fulfillment list remain available without falsely marking AI summary successful. |
| AC-28 | Link verified report recipients for stores A and B through distinct authorized live LINE OAs. Send scheduled reports only through each store's own OA to its authorized linked recipients. Reject cross-store recipients, ordinary customers, revoked members and reused linking tokens. Test quota exhaustion, duplicate retries, opt-out/blocking and provider failures; reports remain available in the dashboard. Separate live and simulated evidence. Add multiple recipient rows, remove recipients, reject duplicate and unverified userIds, and verify at most one provider-accepted send per active recipient per report. |
| AC-29 | Connect two authorized live LINE OAs using distinct credentials. Activate only when token, signature and bot userId match. Reject invalid tokens, mismatched OA credentials, missing/invalid signatures and an OA already bound to another store. Test replacement and disconnection; pending work must not use superseded credentials or disconnected channels after the change takes effect. |
| AC-30 | Inspect database and database backups for absence of plaintext LINE credentials and encryption keys. Reject wrong-key decryption, modified ciphertext/tag and cross-store or cross-credential-type substitution. Test key-version rotation and continued legitimate use without exposing secret values. |
| AC-31 | Test all four roles and cross-tenant access. Only Store Owner with fresh authentication may change own credentials. No role can retrieve stored secrets through APIs. Inspect responses, local storage, logs, traces and AI inputs for secret exposure; test credential-seeking prompt injection. |
| AC-32 | Verify password hashing, session cookie settings, CSRF, rate limiting, expiry and revocation. Review SAST, dependency/secret scans and applicable OWASP control checklist with repair and retest evidence. No confirmed Critical/High vulnerability remains before live release. |
| AC-33 | Test both dashboards with actual test-environment operations for stores A and B covering success, failure, retry, pending, policy-blocked, handoff and unknown outcomes. Reconcile counts and rates with source records under FR-08.12; no unsupported 100% or 0% when the denominator is absent. Charts and drill-down match time/type filters. Retries do not duplicate logical operations or charges. Distinguish API results, provider acceptance and answer evaluation. |
| AC-34 | Test all four roles and direct API requests. Platform Owner sees authorized aggregate and per-store operational metadata; Platform Staff see support-only metadata without internal costs. Store Owner sees own-store service charges and credits; Store Staff cannot see restricted financial details. Reject cross-store identifier substitution. Neither scope exposes prohibited data. Reconcile credits with ledger and distinguish actual, estimated, unknown and simulated financial values. |
| AC-35 | Test service health with real observations or explicitly labeled fault injection, including DB disconnection, provider timeout and missing scheduler heartbeat. Verify status transitions, recovery, Unknown on stale/unobserved data, and sanitized failure reasons/correlation IDs without secrets or customer data. Verify metric persistence across restart and retention bounds. Do not present injected faults as live service observations or claim complete outage detection by an internal observer. |

Proposed AI evaluation: small synthetic conversation suite covering FAQ, availability, multi-turn order, ambiguity/correction, own order status, insufficient knowledge, dispute, malicious instruction and cross-customer access. Include semantic paraphrases, expected source retrieval, stale/archived knowledge, missing evidence, conflicting knowledge versus live tools, and cross-store retrieval. Report retrieval relevance and grounded answer correctness separately, alongside task completion, required clarification/escalation, unsafe action rate and cost; record exact model, commit, fixture, expected/actual. Report measured results only. Mock and live tests separated.

## 11. Technical design constraints

- Shared application and database with separate platform and store administration and authorization. One store per independent Store Owner account, Store Staff associated with that store only, one active LINE OA per store. Verify isolation with at least two synthetic stores.
- Canonical SKU inventory, exact THB amounts, price and shipping-fee snapshots, store-configured shipping fees, and default 30-minute reservations.
- Explicit customer or authorized staff confirmation; Store Owner verifies bank transfers, or backend confirms trusted transaction evidence from the enabled add-on. Payment exceptions require human review.
- LINE event replies for customers; targeted push messages only for reports to verified authorized store recipients. Enforce message quota and do not automatically enable paid overages.
- Google Identity, LINE Messaging API, OpenAI API and private Cloudflare R2 storage require configured access and live verification.
- Use synthetic data for development and demonstrations. Define privacy, retention and access policies before using actual customer data.
- Keep shared customer, channel, knowledge, AI and support modules independent of commerce-specific workflows.
- Use one configurable LLM provider and an embedding model, store-scoped RAG in PostgreSQL/pgvector, and scoped business tools. Validate pgvector support in the target database and the real embedding/retrieval path before release; no extra paid infrastructure without authorization.
- Use a modular monolith and the existing database. Public storefronts, payment gateways, automated refunds, carrier APIs, ERP and recurring subscription billing are outside this release scope.
- Separate simulated top-up adapters from wallet settlement and metering so a future real payment provider can be integrated. Phase 1 credits and service rates are for demonstration; actual AI provider token metering and database credit deductions must work within authorized usage budgets.


