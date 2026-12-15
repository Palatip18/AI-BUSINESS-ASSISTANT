# Technical review checkpoint — 2026-12-15

Review branch: `review/checkpoint-20261215`. Base: `1a846a6`. Review scope is recovery of the inherited application plus credit-engine correctness; this is not production acceptance. The exact checkpoint commit is the commit containing this report.

## Recovery and ownership

- Read SRS v1.0, physical data dictionary/architecture, the 145-item requirement audit and learning pack. Checked Git status/diff/untracked files, local/remote branches and process state before edits.
- Original checkout was on main; most application source was untracked. Recovered 257 tracked/untracked source files into a linked Git worktree on the authorized review branch. No reset, restore, overwrite or commit was made in the original checkout.
- An OpenCode service was running. Its recent activity referred to a separate scratch workspace; its status API required authentication, so idle state could not be established. Isolation avoids concurrent file writes. No worker service was killed and no new external model was invoked.
- Used a separate local PostgreSQL database ending in `_test`, with the existing restricted application role, to avoid resetting development, demo or the inherited test database. Replayed all 12 migrations. Credentials remained ignored and were not printed or committed.
- Applied Systematic Debugging, Test-Driven Development, Receiving Code Review and Verification Before Completion. A separate read-only reviewer found the marker/expiry race and provider-call replay gap. That review supplements the independent review of inherited Claude code; final integration verification belongs to the checkpoint author.

## Findings and fixes

| Finding | Root cause | Result |
|---|---|---|
| P1 duplicate charge | Unique collision fallback still billed the second hold | Claim provider identity before billable writes; duplicate charges zero, releases full hold and flags reconciliation |
| P1 false insufficient credits | Wallet row snapshot retained pre-expiry held amount | Refresh wallet after releasing expired holds |
| P1 marker/expiry race | markIndeterminate wrote usage without wallet/hold lock | Serialize wallet → hold → usage, consistent with settlement/release/expiry |
| P1 duplicate provider invocation | Callers ignored reserve().existing | All runtime provider callers use reserveForCall; existing call key is rejected before provider error handling |
| P1 unreliable usage settlement | Missing categories became zero; repeated/unknown/negative categories were not safely handled | Keep conservative HELD reservation and reconciliation status until complete nonnegative usage is supplied |
| Broken unfinished regressions | Missing tenant argument; pg.Client incorrectly treated as a pool | Corrected test harness and replaced duplicate-charge expectations with at-most-once billing expectations |
| Lint/typecheck gap | Standalone demo importer excluded from typed project; any-based JSON/SQL | Add Prisma script tsconfig to normal checks; validate unknown rows/fields, type SQL results; fix seed bounds diagnostics |

RLS, global partial unique index and ledger constraints remain intact. No new migration was needed. SAVEPOINT surrounds only the provider-ID claim; recover P2002 by rollback-to-savepoint, release it, then perform ordinary usage/ledger updates. Unexpected failures roll back the full transaction. Cross-store uniqueness is checked by PostgreSQL without reading another store's record or enabling platform contexts.

## Executed verification

| Check | Command | Result |
|---|---|---|
| Install | pnpm install --frozen-lockfile | PASS; offline attempt lacked cached tarballs, normal install completed without lock changes |
| Typecheck | pnpm typecheck | PASS, including Prisma scripts/importer |
| Lint | pnpm lint | PASS |
| API unit | pnpm test | 209 passed / 16 suites |
| Web unit | pnpm test | 35 passed / 7 files |
| DB integration | pnpm --filter api test:db | 208 passed / 17 suites; real local PostgreSQL + pgvector, restricted runtime role |
| Credit regressions | pnpm --filter api test:db --testPathPatterns=credit-regressions | 19 passed |
| Provider-call concurrency | credit-regressions + knowledge DB suites | 24 passed before the final six boundary cases were added; final full DB run includes all cases |
| E2E | pnpm test:e2e | 20 passed Chromium desktop tests; MOCK providers, synthetic accounts, isolated review DB |
| Build | pnpm build | PASS for API and web |
| Importer | pnpm --filter api exec tsx prisma/demo-import/import-demo.ts --dry-run | PASS; static validation only, no DB connection/account-password loading |
| Secrets | Gitleaks 8.30.1, default rules, redacted reports | Source snapshot and Git history scanned before push; see scan evidence |

Regression evidence includes normal captured-rate settlement, explicit zero usage, bound cap, same-store and cross-store duplicate IDs, concurrent cross-store uniqueness, concurrent same-hold retries, settlement/release race, marker lock contention observed through pg_locks, tenant denial, whole-transaction rollback/retry, null IDs, release/expiry, ledger sums, and service-boundary embedding invocation count.

TDD evidence: the initial corrected harness produced four behavioral failures (duplicate billing in three cases and stale wallet); the marker/service tests produced two expected failures; the malformed-usage tests exposed four unsafe cases (plus two cascading fixture-state failures in that red run). Each change was followed by green regression runs and the full suite. Logs are retained locally, excluded from Git; the handover evidence bundle contains sanitized copies.

## Web test-count investigation

The prior 41-test run contained 22 security-header cases plus 19 other cases across seven files. The nonce CSP update replaced that security test file with 10 cases, leaving 29 tests across the same seven files. The original test fixture and local edit history confirm replacement during the CSP change, not test discovery exclusion.

Some former cases were consolidated loops; old static-CSP/unsafe-inline expectations became obsolete. Coverage of Referrer-Policy, Permissions-Policy and Cross-Origin-Opener-Policy values was lost. Six focused regression cases now cover those protections in all modes plus default-src, base-uri and form-action, giving 35 current tests. Counts are not used as a substitute for behavioral coverage. Nonce, injection blocking and hydration are also exercised by browser E2E tests.

## Secret-scan review

An initial scan found three generic-api-key matches in synthetic LINE fixtures: two copies of a reply token and one MOCK access token. Replaced the reply fixture with an explicit synthetic string. The remaining token has a line-specific `gitleaks:allow` annotation explaining its MockLineClient-only format. No file-wide or rule-wide ignore was added. No credential was found in the publishable candidate. Local environment files, internal notes, demo account material, raw traces, dependency directories and generated outputs remain excluded.

## Open issues and verification limits

- FR-09.04 is **Partial**: no automated credit reconciliation worker or correction API/UI exists. Indeterminate holds can be settled later through the engine with complete evidence; terminal duplicate records cannot be re-settled. Disputed call ID/raw reported units are not retained in duplicate records.
- Expiry still treats unmarked PENDING usage as releasable. A process crash after provider dispatch but before recording an indeterminate result can be indistinguishable from a never-dispatched call. The lock-race fix does not prove crash-safe external exactly-once processing.
- Duplicate identity is global per provider/model; provider-account namespace and attribution require live contract verification before production use. No unique constraint was weakened.
- No live OpenAI/LINE/Google/R2, real-money billing, live answer-quality benchmark, hosted smoke, mobile/accessibility acceptance or deployment was executed. Report recipient account linking remains unimplemented; other gaps are preserved in the [145-item audit](../REQUIREMENT-AUDIT-145.md).
- Demo importer database write/idempotency paths and the newly typechecked seed were not executed. Importer SQL and target guards are preserved; dry-run passed. This checkpoint does not certify its real import path.
- Known non-failing tool warnings: Node experimental VM modules, Vite future native-config compatibility and Playwright color environment. No pg overlapping-query deprecation occurred in the final DB run.
- Secret scanning and exercised security tests do not constitute full SAST/dependency review or ASVS certification. The audit retains those gaps.

## Git checkpoint

Only the authorized review branch may be committed/pushed. No force push, merge to main, deployment, additional paid provider call or feature outside SRS was performed. Public product evidence and an updated learning pack are included; private orchestration/account information is excluded. See `git show --stat` for the full recovered checkpoint file inventory and the handover report for source-snapshot-relative changes and final commit SHA.

Machine-readable results and evidence digests: [verification JSON](checkpoint-20261215-verification.json). An inherited blank line at EOF in the initial migration is reported by git diff --check; it was preserved to avoid changing an applied migration checksum.

## Post-merge verification (integration/reconcile-checkpoint-20261215)

Baseline `8fce156` plus three additive DB specs (order-rules, platform-invite, my-orders isolation). The credit engine and its regression tests are the stricter `8fce156` versions; the earlier looser duplicate-charge variant was not carried over. Results below were produced on the merged tree, not carried over from earlier runs.

| Check | Result |
|---|---|
| Typecheck (api incl. prisma scripts, web) | clean |
| Lint (api, web) | clean |
| Unit: api / web | 209/209 (16 suites) / 35/35 (7 files) |
| DB integration (`test:db`) | 217/217, 20 suites; no `client.query` deprecation |
| E2E (Playwright) | 20/20 |
| Secret scan (pattern scan of 269 tracked files; no gitleaks installed) | no findings; no env/credential files tracked |
| Billing integrity | duplicate provider call id charges zero, flags PENDING_RECONCILIATION, releases the hold, retry is idempotent; concurrent settlement/release, expiry and indeterminate paths pass |

Limits: pattern scan is not a full SAST/dependency review; all provider calls were mocks (no live OpenAI/LINE/Google/R2). Playwright logged a WebServer stream-abort message at teardown; the tests themselves passed.
