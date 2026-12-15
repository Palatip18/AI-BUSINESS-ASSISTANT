/** @type {import('jest').Config} */
export default {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  extensionsToTreatAsEsm: [".ts"],
  resolver: "<rootDir>/jest.resolver.cjs",
  transform: { "^.+\\.ts$": ["ts-jest", { useESM: true }] },
};
