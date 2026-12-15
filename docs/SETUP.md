# Setup

Run commands from the repository or linked review checkout root. See package.json for the checked tool versions.

## Prerequisites

- Node.js >=24 (package.json engines).
- pnpm 12.25.1 (packageManager field).
- PostgreSQL 18 (local cluster `18/aba`) with pgvector.

## Install

```sh
pnpm install
```

## Environment

Copy the example file and fill local values; never commit `.env`:

```sh
cp .env.example .env
```

`.env` is git-ignored and secrets belong only in backend environment secrets (or a secret manager separate from the database). List of variable names (no values):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Connection string for the application database. |
| `TEST_DATABASE_URL` | Connection string for the test database. |
| `TEST_MIGRATION_DATABASE_URL` | Connection string used for test migrations. |
| `SESSION_SECRET` | Secret used to sign session cookies. |
| `WEB_ORIGIN` | Origin of the web application. |
| `STORAGE_DIR` | Local directory used for local object storage. |
| `LINE_PROVIDER` | Selects the LINE provider mode (MOCK or LIVE). |
| `LINE_CREDENTIAL_KEYS` | Key material for encrypting LINE credentials with AES-256-GCM. |
| `LINE_CREDENTIAL_ACTIVE_KEY` | Active key version used for LINE credential encryption. |
| `AI_PROVIDER` | Selects the AI provider mode (MOCK or LIVE). |
| `OPENAI_API_KEY` | API key for the OpenAI provider. |
| `OPENAI_CHAT_MODEL` | Chat model used with the OpenAI provider. |
| `REPORT_SCHEDULER_SECONDS` | Interval for the report scheduler. |
| `HEALTH_PROBE_SECONDS` | Interval for health probing. |
| `AUTH_RATE_LIMIT` | Rate-limit setting for authentication endpoints. |
| `GOOGLE_CLIENT_ID` | Google OIDC client ID. |
| `GOOGLE_CLIENT_SECRET` | Google OIDC client secret. |

## Database and migrations

Local PostgreSQL runs in WSL (cluster `18/aba` on `127.0.0.1:5433`). WSL stops when idle; open a WSL terminal or keep it alive with `wsl -d Ubuntu -- sleep infinity` in another window while developing.

```sh
# Inside WSL, one-time / idempotent:
sudo bash /mnt/x/AI-BUSINESS-ASSISTANT/.internal/db-setup/wsl-postgres-setup.sh

# Apply migrations to aba_dev
pnpm --filter api db:migrate:deploy
pnpm --filter api db:migrate:status

# Synthetic 2-store data (repeatable)
pnpm --filter api db:seed

# Wipes + migrates aba_test and runs the DB integration suite
pnpm --filter api test:db

# Dev only: create a new migration after editing schema.prisma
pnpm --filter api db:migrate:dev
```

API readiness: `GET /health/ready` (HTTP 200 means the database is reachable).

## Running in development

```sh
pnpm dev                     # web http://localhost:3000 + api http://localhost:4000
pnpm --filter web dev        # web only
pnpm --filter api dev        # api only (Swagger: /docs, health: /health)
```

## Checks and tests

```sh
pnpm typecheck
pnpm lint
pnpm format                  # or pnpm format:check
pnpm test                    # web Vitest + api Jest
pnpm build
pnpm test:e2e                # Playwright; starts both dev servers itself
```

First time on a machine:

```sh
pnpm --filter e2e exec playwright install chromium
```

Database tests: `pnpm --filter api test:db` (wipes + migrates `aba_test`, runs the DB integration suite).

## MOCK vs LIVE providers

- MOCK is the default outside production.
- Production requires live providers.

Live LINE, OpenAI, Google OIDC and R2 are not verified in this checkpoint. See [QA results](qa/CHECKPOINT-20261215.md) for executed tests and open gaps. Runtime provider mode values are lowercase `mock` / `live`.
