import { validateEnv } from "./env.js";

const base = {
  DATABASE_URL: "postgresql://user:pass@db.example:5432/app",
  SESSION_SECRET: "x".repeat(32),
  WEB_ORIGIN: "http://localhost:3000/",
  STORAGE_DIR: ".storage",
};

describe("validateEnv", () => {
  it("applies defaults for development", () => {
    expect(validateEnv(base)).toEqual({
      NODE_ENV: "development",
      API_PORT: 4000,
      DATABASE_URL: base.DATABASE_URL,
      SESSION_SECRET: base.SESSION_SECRET,
      SESSION_TTL_HOURS: 12,
      WEB_ORIGIN: "http://localhost:3000",
      COOKIE_SECURE: false,
      TRUST_PROXY_HOPS: 0,
      AUTH_RATE_LIMIT: 10,
      STORAGE_DIR: ".storage",
      HEALTH_PROBE_SECONDS: 60,
      REPORT_SCHEDULER_SECONDS: 60,
      LINE_PROVIDER: "mock",
      AI_PROVIDER: "mock",
    });
  });

  it("requires DATABASE_URL, a long SESSION_SECRET and WEB_ORIGIN", () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL.*SESSION_SECRET.*WEB_ORIGIN/);
    expect(() => validateEnv({ ...base, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
  });

  it("forces secure cookies and https origin in production", () => {
    const prod = validateEnv({
      ...base,
      NODE_ENV: "production",
      WEB_ORIGIN: "https://app.example.com",
      OPENAI_API_KEY: "placeholder-not-a-real-key",
      OPENAI_CHAT_MODEL: "placeholder-model",
    });
    expect(prod.COOKIE_SECURE).toBe(true);
    expect(() => validateEnv({ ...base, NODE_ENV: "production" })).toThrow(/https/);
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: "production",
        WEB_ORIGIN: "https://a.example",
        COOKIE_SECURE: "false",
      }),
    ).toThrow(/COOKIE_SECURE/);
  });

  it("requires live AI with a key in production and rejects unknown providers", () => {
    expect(() => validateEnv({ ...base, AI_PROVIDER: "live" })).toThrow(/OPENAI_API_KEY/);
    expect(() => validateEnv({ ...base, AI_PROVIDER: "other" })).toThrow(/AI_PROVIDER/);
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: "production",
        WEB_ORIGIN: "https://a.example",
        AI_PROVIDER: "mock",
        OPENAI_API_KEY: "x",
      }),
    ).toThrow(/AI_PROVIDER must be live/);
  });

  it("requires Google client id and secret together", () => {
    expect(() => validateEnv({ ...base, GOOGLE_CLIENT_ID: "id" })).toThrow(/GOOGLE/);
  });
});
