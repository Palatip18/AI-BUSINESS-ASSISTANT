/**
 * Database integrity tests against the isolated TEST database (real PostgreSQL).
 * The global setup wipes and re-migrates the test database, so it refuses any other target.
 * @type {import('jest').Config}
 */
export default {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/*.db-spec.ts"],
  // The seed spec needs an otherwise empty database: it runs alone via `pnpm test:db:seed`.
  testPathIgnorePatterns: ["/node_modules/", "seed-repeatable"],
  globalSetup: "<rootDir>/test-db-setup.js",
  extensionsToTreatAsEsm: [".ts"],
  resolver: "<rootDir>/jest.resolver.cjs",
  transform: { "^.+\.ts$": ["ts-jest", { useESM: true }] },
  testTimeout: 30000,
};
