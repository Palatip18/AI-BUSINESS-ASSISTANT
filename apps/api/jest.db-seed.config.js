import base from "./jest.db.config.js";

/** Runs only the repeatable-seed spec against a freshly migrated, empty test database (NFR-02). */
export default { ...base, testPathIgnorePatterns: ["/node_modules/"], testMatch: ["**/seed-repeatable.db-spec.ts"] };
