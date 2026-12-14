# Engineering Guidelines

## Scope and architecture
Follow [SRS v1.0](docs/AI_BUSINESS_ASSISTANT_SRS_v1.0.md). Maintain a modular monolith using Next.js, NestJS REST/Swagger, PostgreSQL, Prisma and strict TypeScript. Use Tailwind/shadcn where appropriate, with a BFF for the authenticated dashboard. Keep business rules and authorization in the backend. Prefer straightforward code, small focused modules, meaningful names, consistent formatting and framework capabilities over unnecessary abstractions. Apply KISS/YAGNI; do not introduce infrastructure without a demonstrated need.

## Product invariants
Use real AI for the live conversational workflow; label mocks clearly and limit them to test/demo fixtures. Ground answers in approved store knowledge and scoped database tools. Clarify missing details; never invent prices, stock, policies, payment or shipment status. Separate order proposals from explicit customer/staff confirmation. Calculate prices and reserve stock transactionally in the backend. AI cannot approve payment or directly mutate stock/permissions. Only an authorized store Owner verifies payment. LINE is reply-only in Phase 1. Persist order, chat and support history in PostgreSQL. Keep shared modules independent of commerce-specific logic. Follow the SRS scope and exclude future modules until their requirements are approved.

## Security and privacy
Follow applicable OWASP ASVS and Web/LLM Top 10 controls and the SRS. Deny by default; enforce authenticated sessions, current roles and resource-scoped queries. Validate Google OIDC identity server-side using stable issuer/subject; never link accounts solely by email. Verify raw LINE webhook signatures and deduplicate events. Validate requests and AI outputs, apply appropriate injection/XSS/CSRF protections, bounded retries, rate limits and deadlines. Use DB constraints and transactions for stock, confirmation, payment and expiry. Keep R2 objects private with validated file content and short-lived authorized URLs. Keep credentials server-side and out of code, logs, fixtures and public documentation. Use synthetic data. Restrict tool permissions; no arbitrary commands. Do not incur external costs without authorization.

## Quality and verification
Keep migrations, repeatable seeds, lockfiles, environment examples with placeholders and clear scripts. Verify lint, typecheck, build, unit/integration/E2E tests, authorization, isolation, concurrency, idempotency, responsive UI and applicable security controls. Test the actual integrated workflow with authorized service access; never label mocked tests as live verification. Record exact results, commit, evidence and limitations. Fix critical/high security defects before release. Maintain public product documentation and technical evidence. Preserve unrelated changes and use normal reviewed Git workflows.

## Repository hygiene
Track only product documentation, source code and relevant technical evidence. Keep private notes and confidential material outside tracked files; never force-add ignored paths or include private information in commit messages, issues, pull requests or build artifacts.
