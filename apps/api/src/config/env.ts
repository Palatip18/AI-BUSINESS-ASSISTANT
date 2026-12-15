export interface Env {
  NODE_ENV: "development" | "test" | "production";
  API_PORT: number;
  DATABASE_URL: string;
  /** HMAC key for session cookies and CSRF tokens (>= 32 bytes of randomness). */
  SESSION_SECRET: string;
  SESSION_TTL_HOURS: number;
  /** Public origin of the web app (BFF); state-changing requests must come from it. */
  WEB_ORIGIN: string;
  /** Secure cookies (HTTPS). Always true in production. */
  COOKIE_SECURE: boolean;
  /** Number of reverse proxies in front of the API (for client IP in rate limiting). */
  TRUST_PROXY_HOPS: number;
  /** Login/register/Google attempts per client IP per minute, per route. */
  AUTH_RATE_LIMIT: number;
  /** Private directory for LOCAL object storage (development/test). Never inside a public web root. */
  STORAGE_DIR: string;
  /** Seconds between read-only health probes; 0 disables (tests). */
  HEALTH_PROBE_SECONDS: number;
  /** Seconds between report-scheduler ticks; 0 disables (tests). */
  REPORT_SCHEDULER_SECONDS: number;
  /** "mock" (default outside production) or "live" (api.line.me). */
  LINE_PROVIDER: "mock" | "live";
  /** Comma-separated `version:base64(32 bytes)` keys for LINE credential encryption (backend secret). */
  LINE_CREDENTIAL_KEYS?: string;
  LINE_CREDENTIAL_ACTIVE_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** "mock" (default outside production; deterministic, no network, labelled MOCK) or "live" (OpenAI). */
  AI_PROVIDER: "mock" | "live";
  /** Backend-only OpenAI key; required when AI_PROVIDER=live. Never logged or returned. */
  OPENAI_API_KEY?: string;
  /** Live chat model name; must be chosen by the Owner (cost). Required when AI_PROVIDER=live. */
  OPENAI_CHAT_MODEL?: string;
}

const NODE_ENVS = ["development", "test", "production"] as const;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;

/** Validates process environment at startup; fails closed on invalid values. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const errors: string[] = [];

  const nodeEnv = (str(raw.NODE_ENV) ?? "development") as Env["NODE_ENV"];
  if (!NODE_ENVS.includes(nodeEnv)) errors.push(`NODE_ENV must be one of ${NODE_ENVS.join(", ")}`);
  const production = nodeEnv === "production";

  const int = (name: string, fallback: number, min: number, max: number): number => {
    const value = Number(str(raw[name]) ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      errors.push(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
  };
  const port = int("API_PORT", 4000, 1, 65535);
  const ttl = int("SESSION_TTL_HOURS", 12, 1, 24 * 14);
  const proxyHops = int("TRUST_PROXY_HOPS", 0, 0, 5);
  const authRateLimit = int("AUTH_RATE_LIMIT", 10, 1, 10_000);
  const probeSeconds = int("HEALTH_PROBE_SECONDS", 60, 0, 3600);
  const reportSeconds = int("REPORT_SCHEDULER_SECONDS", 60, 0, 3600);

  const databaseUrl = str(raw.DATABASE_URL);
  if (!databaseUrl || !/^postgres(ql)?:\/\//.test(databaseUrl)) {
    errors.push("DATABASE_URL must be a postgresql:// connection string");
  }

  const sessionSecret = str(raw.SESSION_SECRET);
  if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
    errors.push("SESSION_SECRET must be at least 32 characters of random data");
  }

  const webOrigin = str(raw.WEB_ORIGIN);
  let origin = "";
  try {
    origin = new URL(webOrigin ?? "").origin;
  } catch {
    errors.push("WEB_ORIGIN must be an absolute URL such as https://app.example.com");
  }
  if (production && origin && !origin.startsWith("https://"))
    errors.push("WEB_ORIGIN must use https in production");

  const secureRaw = str(raw.COOKIE_SECURE);
  const cookieSecure = production ? true : secureRaw === undefined ? false : secureRaw === "true";
  if (production && secureRaw === "false")
    errors.push("COOKIE_SECURE cannot be false in production");

  const storageDir = str(raw.STORAGE_DIR) ?? ".storage";
  if (production && !str(raw.STORAGE_DIR))
    errors.push("STORAGE_DIR must be set explicitly in production");

  const lineProvider = (str(raw.LINE_PROVIDER) ??
    (production ? "live" : "mock")) as Env["LINE_PROVIDER"];
  if (lineProvider !== "mock" && lineProvider !== "live")
    errors.push("LINE_PROVIDER must be mock or live");
  if (production && lineProvider !== "live")
    errors.push("LINE_PROVIDER must be live in production");
  const lineKeys = str(raw.LINE_CREDENTIAL_KEYS);
  const lineActive = str(raw.LINE_CREDENTIAL_ACTIVE_KEY);
  if (Boolean(lineKeys) !== Boolean(lineActive)) {
    errors.push("LINE_CREDENTIAL_KEYS and LINE_CREDENTIAL_ACTIVE_KEY must be set together");
  }

  const googleId = str(raw.GOOGLE_CLIENT_ID);
  const googleSecret = str(raw.GOOGLE_CLIENT_SECRET);
  if (Boolean(googleId) !== Boolean(googleSecret)) {
    errors.push("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together");
  }

  const aiProvider = (str(raw.AI_PROVIDER) ?? (production ? "live" : "mock")) as Env["AI_PROVIDER"];
  if (aiProvider !== "mock" && aiProvider !== "live")
    errors.push("AI_PROVIDER must be mock or live");
  if (production && aiProvider !== "live") errors.push("AI_PROVIDER must be live in production");
  const openaiKey = str(raw.OPENAI_API_KEY);
  if (aiProvider === "live" && !openaiKey)
    errors.push("OPENAI_API_KEY is required when AI_PROVIDER=live");
  const chatModel = str(raw.OPENAI_CHAT_MODEL);
  if (aiProvider === "live" && !chatModel)
    errors.push("OPENAI_CHAT_MODEL is required when AI_PROVIDER=live");

  if (errors.length > 0) throw new Error(`Invalid environment: ${errors.join("; ")}`);

  return {
    NODE_ENV: nodeEnv,
    API_PORT: port,
    DATABASE_URL: databaseUrl as string,
    SESSION_SECRET: sessionSecret as string,
    SESSION_TTL_HOURS: ttl,
    WEB_ORIGIN: origin,
    COOKIE_SECURE: cookieSecure,
    TRUST_PROXY_HOPS: proxyHops,
    AUTH_RATE_LIMIT: authRateLimit,
    STORAGE_DIR: storageDir,
    HEALTH_PROBE_SECONDS: probeSeconds,
    REPORT_SCHEDULER_SECONDS: reportSeconds,
    LINE_PROVIDER: lineProvider,
    AI_PROVIDER: aiProvider,
    ...(openaiKey ? { OPENAI_API_KEY: openaiKey } : {}),
    ...(chatModel ? { OPENAI_CHAT_MODEL: chatModel } : {}),
    ...(lineKeys && lineActive
      ? { LINE_CREDENTIAL_KEYS: lineKeys, LINE_CREDENTIAL_ACTIVE_KEY: lineActive }
      : {}),
    ...(googleId && googleSecret
      ? { GOOGLE_CLIENT_ID: googleId, GOOGLE_CLIENT_SECRET: googleSecret }
      : {}),
  };
}
