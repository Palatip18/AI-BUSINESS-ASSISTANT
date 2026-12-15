# Demo dataset importer (`aba_demo`)

Imports the R2D2 demo dataset (`.internal/demo-data-1.0.0/`, git-ignored) into the separate local database
`aba_demo`. It refuses any other database name and never touches `aba_dev` / `aba_test`.

## Steps (from `apps/api`)

1. The Owner creates `aba_demo` with the `vector`, `citext` and `btree_gist` extensions (superuser step).
2. Migrate with the migration role, URL derived from `MIGRATION_DATABASE_URL` with the database name
   replaced by `aba_demo` (set it only in that command's environment; do not print it):
   `MIGRATION_DATABASE_URL=<demo url> pnpm exec prisma migrate deploy`
3. Static check only, no DB connection: `pnpm exec tsx prisma/demo-import/import-demo.ts --dry-run`
4. Import: `pnpm exec tsx prisma/demo-import/import-demo.ts`
   (reads the root `.env`, derives the `aba_demo` URL in memory, reads local passwords from
   `DEMO-ACCOUNTS.md`, stores only Argon2id hashes made by `src/auth/password.ts`).
5. Run it again: every "insertedThisRun" value must be 0 and counts must not change.

Options: `--json-out=<file>` writes the compatibility summary; `--with-evidence=<dir>` stores the 30 evidence
PNGs in the app's LocalObjectStorage key format under `<dir>` and imports the EvidenceFile rows (default: held,
Payment/CreditTopUp `evidence_id` is NULL). `DEMO_DATASET_DIR` overrides the dataset folder.

## Behaviour

- Platform tables in one transaction; then one transaction per store (merchant + OWNER membership together,
  `app.merchant_id` set transaction-locally). Orders are inserted as DRAFT, lines added, then the final state applied.
- Insert-or-skip by id; nothing is updated, deleted or truncated (ledger, movements, order events are insert-only).
- Value adaptations to the schema's CHECKs are logged in the dry-run output and in
  `.internal/demo-data-1.0.0-IMPORT-REPORT.md`. Static validation runs first and aborts before any write.
- Passwords are never printed or written to files.
