# Software Requirements Specification (SRS)
## AI Business Assistant — AI-Powered Customer Service and Back-Office Management System

Version: 1.0 (SUBMISSION CANDIDATE — awaiting TA acceptance)  
Date: 14 December 2026 / 14 ธันวาคม 2569  
Target: DevNest Personal Project — final exam 28 December 2026  
Status: Requirements baseline prepared under Owner's delegated design authority. Not yet accepted by TA; not implemented. Target repository: Palatip18/AI-BUSINESS-ASSISTANT (new, not created as of preparation).

## 1. Introduction

### 1.1 Purpose
ระบบบริหารคำสั่งซื้อและบริการลูกค้าสำหรับร้านค้าออนไลน์ไทยที่ขายสินค้าผ่านแชท โดยนำ OrderFlow Admin OS และ AI Customer Support มารวมเป็นแอปเดียว ลดการตอบคำถามซ้ำ การจดออเดอร์ผิด การขายเกินสต็อก และการสลับหน้าจอของแอดมิน

### 1.2 Product positioning and business problem
วิสัยทัศน์ผลิตภัณฑ์: ผู้ช่วย AI ที่ดูแลลูกค้าและดำเนินงานหลังบ้านให้ธุรกิจทั้งประเภทขายสินค้าและให้บริการ โดยใช้ข้อมูลธุรกิจที่ตรวจสอบได้และกฎที่ควบคุมโดย Backend สำหรับ Phase 1 ให้พิสูจน์กระบวนการขายสินค้าออนไลน์ผ่าน LINE OA ก่อน ไม่อ้างว่ารองรับธุรกิจบริการแล้ว

ลูกค้าถามราคา สี ขนาด สต็อก วิธีชำระเงิน และสถานะจัดส่งผ่านข้อความอิสระ พนักงานต้องค้นข้อมูล ยืนยันคำสั่งซื้อ จองสินค้า ตรวจชำระเงิน และส่งต่อเคสให้คนรับผิดชอบเอง ข้อมูลที่แยกกันทำให้เสี่ยงตอบผิดหรือทำรายการซ้ำ

### 1.3 Objectives
- ลูกค้าได้รับคำตอบจากข้อมูลร้านและสินค้าจริงในระบบ ไม่ใช่ FAQ แบบตายตัว
- AI ช่วยตีความบทสนทนาและสั่งงานผ่านเครื่องมือที่จำกัดสิทธิ์ โดย Backend เป็นผู้คำนวณราคา ตรวจสต็อก และควบคุมการเปลี่ยนสถานะ
- พนักงานตรวจสอบคำสั่งซื้อ หลักฐานการชำระเงิน เคสที่ AI ทำไม่ได้ และจัดส่งจากหน้าจอเดียว
- เก็บข้อมูลและประวัติใน PostgreSQL อย่างถูกต้องและตรวจสอบย้อนหลังได้
- เจ้าของโครงการสามารถอ่าน ตรวจสอบ Debug และอธิบายโค้ดที่ AI ช่วยพัฒนาได้
- ประเมินจากการทดสอบจริง ไม่อ้างอัตราประหยัดเวลา ยอดขาย หรือ automation rate ก่อนมีข้อมูล

### 1.4 Stakeholders
เจ้าของร้าน (Owner), พนักงาน (Staff), ลูกค้า LINE OA (Customer), ผู้ประเมิน DevNest (TA/Instructor)

### 1.5 Baseline / reuse
| Source | สิ่งที่มีตามหลักฐานเดิม | งานที่ต้องทำ |
| --- | --- | --- |
| OrderFlow Admin OS (main d152534) | Next.js UI, order lifecycle simulator, SKU/variant rules, mock dashboard, LINE webhook/reply-only alpha, SQL draft | ย้าย business logic ไป NestJS; PostgreSQL/Prisma persistence; auth; remove mock from real flow; fix merchant scoping |
| AI Customer Support (repo ai-customer-support, verified app b26d761) | AI tool calling, clarification-first, knowledge search, server-owned context, handoff, known prototype defects; fictional gaming data | reuse principles and suitable original code after review; replace gaming domain with store records; real merchant authorization; durable conversations and cases |
| DevNest Expense Tracker AI | learning reference for Next.js/NestJS/BFF, auth, validation and human approval | study patterns only; do not copy unlicensed code |

Old test counts are evidence of the old projects only, not results for this integrated system. No reuse of real employer/customer data.

## 2. Phase 1 scope — submission candidate

### 2.1 Phase 1 Must (graduation MVP)
- Staff/Owner signup, sign-in by email/password or Google Login (OpenID Connect), logout and authorization; store isolation; Owner manages staff and store policies.
- Product catalog, SKU/variants, prices, available/reserved stock and stock adjustments.
- LINE OA inbound chat/reply and unified internal inbox; admin can create an order manually.
- Real AI customer support: interpret Thai messages, answer from approved knowledge and scoped tools, clarify missing information, suggest structured orders, ask customer confirmation; escalate uncertain cases.
- Order lifecycle: confirmation, atomic stock reservation, expiry/cancel release, payment evidence and manual verification, shipping details, ready-to-ship, shipment and completion.
- Customer profiles tied to verified channel identity; conversation history; support cases and manual replies subject to available channel permissions.
- Dashboard from actual DB (orders, verified sales, outstanding, stock, open cases); audit trail.
- Three distinct external service types selected for Phase 1: LINE Messaging API (communication), OpenAI API (AI), Cloudflare R2 (private evidence storage). Verify availability, course eligibility and approved usage budget before live calls.
- Real API, DB, responsive UI, Swagger, tests, README, deploy/smoke verification.

### 2.2 Should (only after Must)
- English chat, product image management, configurable low-stock alerts, canned staff replies, richer analytics.
- Optional external bank-slip verification, only with approved provider, budget and real verification evidence; not a prerequisite for manual verification.

### 2.3 Out of scope for Phase 1
Service appointments, queue management, calendar/resource scheduling, Facebook/TikTok/Instagram integrations, live-comment automation, public ecommerce storefront, online checkout/payment gateway, autonomous money movement/refunds, automatic bank verification without provider, shipping carrier APIs, accounting/ERP, subscription billing, full RAG/vector infrastructure, autonomous agents, source code testing, microservices/queues. No claim of production SaaS readiness.

### 2.4 Future product extensions (not Phase 1 requirements)

- Commerce: verified payment provider, scheduled daily operational report, additional channel adapters and live-commerce intake; verified customer identity linkage across channels.
- Service businesses (e.g. salon, repair shop, car wash): service catalog and duration, staff/resource availability, appointments and walk-in queues, booking/rescheduling/cancellation, check-in and queue status, reminders where authorized. AI checks availability and asks for missing details; Backend validates and commits reservations atomically, prevents overlapping capacity and duplicate bookings. Customers see only their own records. 
- Reuse account/store permissions, channel identity, inbox, AI knowledge/tools, handoff and audit. Keep product order/inventory logic separate from future service booking/queue logic. No generic workflow engine, future database tables or booking UI required in Phase 1.

## 3. Roles and permissions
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
| FR-01.01 | Owner registers with email/password, creates a store, signs in/out; passwords are securely hashed. Staff invited/assigned by Owner; no self-promotion. Use expiring single-use invitation accepted by the intended authenticated account; no automatic account linking. |
| FR-01.02 | Server validates session/JWT; protect routes and APIs. |
| FR-01.03 | Owner adds/revokes store staff, updates store settings and public sales/payment/shipping policies. Revocation takes effect on subsequent protected requests. |
| FR-01.04 | Persist tenant/merchant identity and membership; scope all data. Initial demo may bind one authorized LINE OA to one store; do not pretend multi-OA onboarding works. |
| FR-01.05 | Owner and Staff can register/sign in with Google via OpenID Connect as an alternative to email/password. Validate the Google identity server-side, map the stable issuer/subject to a local UserAccount, and issue the same application session. Google sign-in does not grant store membership, Owner privileges in an existing store, or bypass invitations. Do not automatically merge accounts solely by matching email. Explicit authenticated linking or a separate account-recovery flow is required for an existing account. Logout terminates the application session. |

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
| FR-04.01 | Use real AI provider to understand Thai natural language, intent, context, product/variant/quantity and follow-up questions; mock is limited to tests/simulator. |
| FR-04.02 | Answer general product, stock, shipping, payment-policy and return-policy questions from approved store knowledge and canonical DB records; do not guess price/stock/policy. |
| FR-04.03 | Ask for missing/conflicting details before proposing order; handle customer correction and topic changes without silently duplicating orders. |
| FR-04.04 | Expose narrow tools: search products, get availability, search approved knowledge, get own order/payment/shipment status, propose order draft, request handoff. Server binds store/customer IDs and validates args/results; no raw SQL or arbitrary tools. |
| FR-04.05 | Customer explicitly confirms current product/variant/quantity/price/shipping fee summary before Backend reserves stock and creates actionable order; for chat confirmation bind the trusted incoming event, pending draft version and customer. Model output alone cannot authorize reservation or payment. Manual staff order requires explicit authorized confirmation with audit actor. |
| FR-04.06 | Unknown, disputed, risky or unsupported requests create/reuse support case with customer-reported vs verified facts and reason. Staff can resolve case; no false promises. |
| FR-04.07 | Record AI run metadata, source/tool references, decision, error and cost/usage where available; redact secrets/PII. Restore conversation and unresolved cases from DB on reload/restart. Limit default agent loop to 4 tool rounds and 6 model calls per turn, with bounded deadline compatible with LINE reply constraints; on timeout send a safe fallback only if a valid reply token remains. Bounded calls, token and retry limits. |
| FR-04.08 | Owner manages approved store knowledge (CRUD, archive, effective status). Basic search sufficient for MVP; no fabricated policy, no need for vector database. |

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
| BR-01 | All customer/order/product/payment/support data belongs to one store; all relationships must preserve store scope. |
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
ISSUE is a review flag derived from unresolved SupportCase/payment exception records, not a lifecycle state that overwrites payment/stock state. Address may be collected before payment; READY_TO_SHIP only after both conditions. Paid cancellations/refunds go to manual case outside automated refund scope. When a validated address already exists, verified payment may transition directly to READY_TO_SHIP atomically; otherwise PAID_WAITING_ADDRESS. Never reserve or release twice. Detailed transition table follows TA acceptance.

## 7. Logical data requirements (not final ERD)
Reuse old relational concepts; reconcile existing SQL and ERD (they differ) after approval.
- UserAccount, ProviderIdentity (unique issuer + subject, linked to UserAccount), Merchant, MerchantMember, MerchantSettings, SalesChannel
- Customer, Conversation, Message
- Product, ProductVariant, StockMovement
- Order, OrderItem, Payment, EvidenceFile, ShippingRecord, OrderEvent
- KnowledgeItem, SupportCase, SupportCaseEvent, AiRun, AuditLog
- MerchantNotification if required by approved scope; otherwise derive issues from real records.
Order ↔ Product is M:N through OrderItem; Product 1:N SKU/variant; Merchant 1:N scoped domain records; Customer 1:N orders/conversations; Order 1:N items/payment attempts/events; support case links only same-store resources. Preserve FK, uniqueness, status checks, tenant-aware constraints and useful indexes. No final count until ERD review. Auth entities not counted as business entities for course requirement.

## 8. Technology and interfaces
- Next.js + TypeScript + Tailwind (reuse existing UI where appropriate), NestJS REST + Swagger/OpenAPI, PostgreSQL + Prisma migrations/seed, Auth.js for Google OIDC and application session, NestJS verifies identity/token and enforces authorization; JWT as appropriate. Modular monolith; BFF for authenticated dashboard; LINE webhook directly to NestJS authorized integration endpoint. AI provider adapter and storage/channel adapters with clear boundaries. No business-state authority in frontend/localStorage.
- API groups (proposed): auth, merchants/members, products/variants/stock, customers/conversations, orders/confirm/cancel, payments/review, evidence, shipping, knowledge, cases, dashboard, webhooks/line. Contract design after SRS approval.
- External integration matrix:
| Provider | Type | Purpose | Status |
| --- | --- | --- | --- |
| LINE Messaging API | communication | webhook/reply/customer channel | existing alpha reported; new backend unverified |
| OpenAI API | AI | natural language and tool calling | prior AI CS verified in separate app; integrated flow unverified |
| Google Identity | authentication (OIDC) | alternative Owner/Staff sign-in | required by Owner; configuration/live verification pending |
| Cloudflare R2 | object storage | private payment evidence | proposed; verify budget/config |
No new spend without Owner consent. Confirm TA accepts three distinct third-party types and whether lesson overlap affects eligibility. No automatic billing activation.

## 9. Non-functional requirements (NFR) and security (SEC)
| ID | Requirement |
| --- | --- |
| NFR-01 | Thai-first, responsive desktop/mobile; accessible forms and clear loading/empty/error states. |
| NFR-02 | Persistent DB; restart does not lose committed business data; migrations and repeatable synthetic seed. |
| NFR-03 | Bounded pagination/payloads/timeouts/retries; avoid long-running unbounded model loops. |
| NFR-04 | Maintainable readable TypeScript, Ponytail/KISS, module boundaries, minimal dependencies, formatter/lint/typecheck/build. |
| NFR-05 | Document API contracts, setup/env, deployment, data flow, tests, limitations. |
| SEC-01 | Secure password hashing, signed expiring session/JWT, protected routes, deny by default, rate limit auth and AI; no shared demo password as actual auth. For Google OIDC use a maintained library, validated state/nonce and PKCE as applicable, strict callback URLs, server-side ID-token signature/issuer/audience/expiry checks, verified email when relied upon, stable issuer/subject identity, minimal scopes, and no automatic account linking by email. Never expose OAuth secrets or tokens to AI, browser logs or public session payloads. |
| SEC-02 | Server-side role and store/customer resource authorization; prevent IDOR/BOLA, privilege escalation and cross-store reads/writes/attachments. |
| SEC-03 | DTO/schema validation, parameterized ORM, safe errors, XSS/CSRF/CORS/security headers as applicable, input size limits. |
| SEC-04 | Secrets only server env; no key/token/PII in repo/client/logs; .env.example blank values; HTTPS when hosted. |
| SEC-05 | Raw LINE signature validation, trusted shop/channel mapping, deduplication, bounded processing, explicit delivery failure. |
| SEC-06 | Private R2 objects, file type/content/size checks, short-lived authorized URLs, no public evidence. |
| SEC-07 | AI prompt injection resistance: untrusted message/KB data, scoped tools, validate structured output, human/customer approval, no arbitrary commands, budget caps. |
| SEC-08 | Transactions/constraints/idempotency for reserve/release/pay/confirm; test concurrency and stale state. |
| SEC-09 | Redact logs, restrict customer data, synthetic demo, synthetic demo only; proposed retention: purge test evidence and messages after 30 days or earlier when no longer needed, except sanitized audit metadata; require documented retention/access policy before actual customer data use; no unsupported PDPA-compliance claim. |
| SEC-10 | Applicable OWASP ASVS and Web/LLM Top 10 controls; dependency/secret checks; no claim of certification. |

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
| AC-13 | Real LINE/OpenAI/R2 integrations tested separately and end-to-end within approved budget; if unavailable mark BLOCKED, do not substitute mocked PASS. |
| AC-14 | Clean install, migration, seed, lint/typecheck/build, unit/integration/E2E, authorization, concurrent stock, security and responsive tests; hosted smoke test and Swagger. |
| AC-15 | Owner demonstrates code reading, API→service→DB data flow, permission boundaries, real bug diagnosis and fix verification; disclose AI assistance under course rules. |

Proposed AI evaluation: small synthetic conversation suite covering FAQ, availability, multi-turn order, ambiguity/correction, own order status, insufficient knowledge, dispute, malicious instruction and cross-customer access. Report task completion, factual correctness, required clarification/escalation, unsafe action rate and cost; record exact model, commit, fixture, expected/actual. No fabricated target scores or carry-over of QA-STUDIO's 40-workflow experiment. Mock and live tests separated.

## 11. DevNest mapping and schedule
| Course area | Proposed coverage |
| --- | --- |
| Auth / roles | Owner + Staff, email/password + Google Login, protected resources |
| Business entities ≥2 | Product/Variant, Order/OrderItem, Payment, SupportCase (in addition to auth) |
| Core features ≥2 | Order/inventory management and AI customer support; payment/shipping workflow |
| Relationships, business logic, CRUD/pagination | FR-02, FR-05, FR-07, BR-01–15 |
| 3 distinct third-party categories | LINE / OpenAI / R2; additional Google Identity authentication; TA confirmation pending |
| Fullstack + quality | Next.js, NestJS, Prisma/PostgreSQL, Swagger, testing, Git |
SRS revision must be accepted by TA before revised ERD/Figma according to course process. Original SRS/ERD deadlines 8/11 Dec have passed; Figma 15 Dec; exam 28 Dec. Because project change is 14 Dec, obtain TA confirmation on revised submission dates and permission to reuse existing work. Do not claim acceptance. Existing milestone dates 21/23/25 Dec are targets subject to TA. Prioritize complete secure workflow; defer Should.

## 12. Design decisions under delegated authority
| ID | Decision / external dependency | Status |
| --- | --- | --- |
| D-01 | Product name AI Business Assistant (Owner decision); independent repository AI-BUSINESS-ASSISTANT. Phase 1 serves online sellers via LINE OA; future service appointments/queues are roadmap only. | selected |
| D-02 | One configured OA/store for live demo; store-scoped schema and Owner/Staff memberships; test isolation with two synthetic stores. | selected |
| D-03 | OpenAI + LINE + R2; Google Identity additionally required for login by Owner on 14 Dec 2026. Do not assume prior keys/quotas carry over. | selected; access/budget/TA acceptance pending |
| D-04 | AI proposes order, explicit customer/staff confirmation authorizes deterministic reservation; Owner manually verifies transfer. | selected |
| D-05 | Exact full transfer only; partial/mismatch/duplicate/refund become human review, no automatic refund. | selected |
| D-06 | One canonical SKU inventory, 30-minute hold default, fixed shipping fee, issue as separate review flag, price snapshot. | selected |
| D-07 | Staff manages products, stock, orders, cases and shipping within assigned store; Owner manages membership, policies, payment approval. Reply-only channel; no promise of unsolicited updates. | selected |
| D-08 | Revised dates, permission to reuse prior work and AI disclosure, course requirements and provider eligibility. | TA confirmation pending |
| D-09 | Synthetic demo accounts/data, private evidence, no public credentials, retention review before actual customer use. | selected |
 
These are technical choices made within the Owner's delegation on 14 Dec 2026, not claims that the TA approved them. Do not require the Owner to re-decide routine choices. Material scope changes, spending, production data, credentials and public deployment still require authorization.

## 13. Source references
- OrderFlow: https://github.com/Palatip18/orderflow-admin-os/tree/d15253423a4dd624cddd1bc5947b561049f90a5c (README, PROJECT_LOCK, ARCHITECTURE, ERD/schema, Sprint 1A report).
- AI CS: https://github.com/Palatip18/ai-customer-support (README, ARCHITECTURE, VERIFICATION-REPORT).
- Course criteria to re-confirm with TA; reused architecture/learning approach is not evidence of new app readiness.

End of submission candidate. Review with TA before final scope freeze and ERD/Figma submission. No implementation or provider verification has been performed for the new app.
