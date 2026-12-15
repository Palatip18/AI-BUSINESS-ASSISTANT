import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Local development reads the repository-root .env; deployed environments inject variables directly.
config({ path: "../../.env", quiet: true });

// Migrations and seeds run as the schema-owner role. The runtime app uses DATABASE_URL (see src/database).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? "" },
});
