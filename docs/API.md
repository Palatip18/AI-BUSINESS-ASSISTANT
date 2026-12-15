# API reference

Generated from the NestJS controllers (`apps/api/src/**/*.controller.ts`) on 2026-12-15. All paths are served by the API (the web app proxies them under `/api`). Interactive schema: Swagger at `/docs` on the API in development.

## Conventions

- **Session:** cookie-based session (HMAC-signed cookie; HttpOnly, SameSite, Secure in production).
- **CSRF:** state-changing requests require the `x-csrf-token` header and an Origin check.
- **Bodies:** JSON bodies are validated strictly (strict zod schemas; UUID ids via `ParseUUIDPipe`).
- **Errors:** errors are generic (DB conflicts mapped to generic 409/503; no stack traces).
- **Access control:** deny-by-default `AuthGuard` with `@Public()`, `@StoreRoles(...)`, `@PlatformRoles(...)`.
- **Role notation:**
  - `Public()` — explicitly public route.
  - `StoreRoles(...)` / `PlatformRoles(...)` — allowed store or platform roles as listed.
  - `Authenticated()` — authenticated route.

## Auth

| Method | Path | Access |
|---|---|---|
| POST | `/auth/register` | Public() |
| POST | `/auth/login` | Public() |
| POST | `/auth/logout` | Authenticated() |
| GET | `/auth/session` | Authenticated() |
| GET | `/auth/providers` | Public() |
| GET | `/auth/google/start` | Public() |
| GET | `/auth/google/callback` | Public() |
| POST | `/onboarding` | Authenticated() |

## Store & Staff

| Method | Path | Access |
|---|---|---|
| GET | `/store/settings` | StoreRoles("OWNER", "STAFF") |
| PUT | `/store/settings` | StoreRoles("OWNER") |
| GET | `/store/members` | StoreRoles("OWNER") |
| POST | `/store/members/:id/revoke` | StoreRoles("OWNER") |
| GET | `/store/invitations` | StoreRoles("OWNER") |
| POST | `/store/invitations` | StoreRoles("OWNER") |
| POST | `/store/invitations/:id/revoke` | StoreRoles("OWNER") |
| POST | `/invitations/accept` | Authenticated() |
| GET | `/store/audit` | StoreRoles("OWNER") |

## Catalog

| Method | Path | Access |
|---|---|---|
| GET | `/catalog/products` | StoreRoles("OWNER", "STAFF") |
| GET | `/catalog/categories` | StoreRoles("OWNER", "STAFF") |
| GET | `/catalog/products/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/catalog/products` | StoreRoles("OWNER", "STAFF") |
| PATCH | `/catalog/products/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/catalog/products/:id/archive` | StoreRoles("OWNER", "STAFF") |
| POST | `/catalog/products/:id/unarchive` | StoreRoles("OWNER", "STAFF") |
| POST | `/catalog/products/:id/variants` | StoreRoles("OWNER", "STAFF") |
| PATCH | `/catalog/variants/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/catalog/variants/:id/stock` | StoreRoles("OWNER", "STAFF") |
| GET | `/catalog/variants/:id/movements` | StoreRoles("OWNER", "STAFF") |

## Customers

| Method | Path | Access |
|---|---|---|
| POST | `/customers` | StoreRoles("OWNER", "STAFF") |
| PATCH | `/customers/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/customers/:id/archive` | StoreRoles("OWNER") |
| GET | `/customers` | StoreRoles("OWNER", "STAFF") |

## Orders & Payments

| Method | Path | Access |
|---|---|---|
| GET | `/orders` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/reconcile-expired` | StoreRoles("OWNER", "STAFF") |
| GET | `/orders/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders` | StoreRoles("OWNER", "STAFF") |
| PUT | `/orders/:id/items` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/waiting-variant` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/resume-draft` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/confirm` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/cancel` | StoreRoles("OWNER", "STAFF") |
| PUT | `/orders/:id/address` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/ship` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/complete` | StoreRoles("OWNER", "STAFF") |
| POST | `/orders/:id/evidence` | StoreRoles("OWNER", "STAFF") |
| GET | `/evidence/:id` | StoreRoles("OWNER") |
| POST | `/payments/:id/verify` | StoreRoles("OWNER") |

## LINE

| Method | Path | Access |
|---|---|---|
| GET | `/store/line` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/line/credentials` | StoreRoles("OWNER") (re-authentication required, throttled) |
| POST | `/store/line/disconnect` | StoreRoles("OWNER") |
| POST | `/webhooks/line/:binding` | Public() |

## Knowledge

| Method | Path | Access |
|---|---|---|
| GET | `/store/knowledge` | StoreRoles("OWNER", "STAFF") |
| GET | `/store/knowledge/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/knowledge` | StoreRoles("OWNER") |
| POST | `/store/knowledge/:id/edit` | StoreRoles("OWNER") |
| POST | `/store/knowledge/:id/approve` | StoreRoles("OWNER") |
| POST | `/store/knowledge/:id/reindex` | StoreRoles("OWNER") |
| POST | `/store/knowledge/:id/archive` | StoreRoles("OWNER") |
| POST | `/store/knowledge/documents` | StoreRoles("OWNER") |
| POST | `/store/knowledge/search` | StoreRoles("OWNER", "STAFF") |

## Inbox & Cases

| Method | Path | Access |
|---|---|---|
| PUT | `/store/ai` | StoreRoles("OWNER") |
| GET | `/store/conversations` | StoreRoles("OWNER", "STAFF") |
| GET | `/store/conversations/:id` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/conversations/:id/takeover` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/conversations/:id/messages` | StoreRoles("OWNER", "STAFF") |
| GET | `/store/support-cases` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/support-cases` | StoreRoles("OWNER", "STAFF") |
| GET | `/store/support-cases/:id/events` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/support-cases/:id/assign` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/support-cases/:id/notes` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/support-cases/:id/reopen` | StoreRoles("OWNER", "STAFF") |
| POST | `/store/support-cases/:id/resolve` | StoreRoles("OWNER", "STAFF") |

## Dashboards

| Method | Path | Access |
|---|---|---|
| GET | `/store/dashboard` | StoreRoles("OWNER", "STAFF") |
| GET | `/platform/dashboard` | PlatformRoles("PLATFORM_OWNER", "PLATFORM_STAFF") |

## Reports

| Method | Path | Access |
|---|---|---|
| GET | `/store/reports` | StoreRoles("OWNER", "STAFF") |
| GET | `/store/reports/schedule` | StoreRoles("OWNER") |
| PUT | `/store/reports/schedule` | StoreRoles("OWNER") |
| POST | `/store/reports/recipients` | StoreRoles("OWNER") |
| DELETE | `/store/reports/recipients/:id` | StoreRoles("OWNER") |
| POST | `/store/reports/generate` | StoreRoles("OWNER", "STAFF") |
| GET | `/store/reports/:id` | StoreRoles("OWNER", "STAFF") |

## Billing

| Method | Path | Access |
|---|---|---|
| GET | `/wallet` | StoreRoles("OWNER") |
| GET | `/wallet/ledger` | StoreRoles("OWNER") |
| GET | `/wallet/usage` | StoreRoles("OWNER") |
| GET | `/wallet/rates` | StoreRoles("OWNER") |
| GET | `/wallet/topups` | StoreRoles("OWNER") |
| POST | `/wallet/topups` | StoreRoles("OWNER") |
| POST | `/wallet/topups/:id/simulate-qr-payment` | StoreRoles("OWNER") |
| PUT | `/wallet/addons/slip-check` | StoreRoles("OWNER") |
| GET | `/platform/billing/topups` | PlatformRoles("PLATFORM_OWNER") |
| POST | `/platform/billing/topups/:id/review` | PlatformRoles("PLATFORM_OWNER") |
| POST | `/platform/billing/rates` | PlatformRoles("PLATFORM_OWNER") |
| GET | `/platform/billing/summary` | PlatformRoles("PLATFORM_OWNER") |

## Platform

| Method | Path | Access |
|---|---|---|
| GET | `/platform/stores` | PlatformRoles("PLATFORM_OWNER", "PLATFORM_STAFF") |
| GET | `/platform/staff` | PlatformRoles("PLATFORM_OWNER") |
| POST | `/platform/staff/:id/revoke` | PlatformRoles("PLATFORM_OWNER") |
| GET | `/platform/invitations` | PlatformRoles("PLATFORM_OWNER") |
| POST | `/platform/invitations` | PlatformRoles("PLATFORM_OWNER") |
| POST | `/platform/invitations/:id/revoke` | PlatformRoles("PLATFORM_OWNER") |
| POST | `/platform-invitations/accept` | Authenticated() |
| GET | `/platform/audit` | PlatformRoles("PLATFORM_OWNER") |

## Health

| Method | Path | Access |
|---|---|---|
| GET | `/health` | Public() |
| GET | `/health/ready` | Public() |
