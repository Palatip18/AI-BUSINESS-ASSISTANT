import { createHmac, timingSafeEqual } from "node:crypto";

/** Claims carried by the session cookie. No roles or tenant: those are read from the database per request. */
export interface SessionClaims {
  userId: string;
  /** UserAccount.session_version as a decimal string (bigint-safe). */
  sessionVersion: string;
  /** Expiry, seconds since epoch. */
  expiresAt: number;
}

const mac = (secret: string, purpose: string, data: string) =>
  createHmac("sha256", secret).update(`${purpose}\n${data}`).digest();

const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export function signSession(claims: SessionClaims, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ u: claims.userId, v: claims.sessionVersion, e: claims.expiresAt }),
  ).toString("base64url");
  return `${payload}.${mac(secret, "session", payload).toString("base64url")}`;
}

/** Returns the claims of a well-formed, correctly signed, unexpired token; otherwise null. */
export function verifySession(
  token: string | undefined,
  secret: string,
  nowSeconds: number,
): SessionClaims | null {
  if (!token || token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload = "", sig = ""] = parts;
  if (!sameBytes(Buffer.from(sig, "base64url"), mac(secret, "session", payload))) return null;
  try {
    const raw = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const { u, v, e } = raw;
    if (typeof u !== "string" || typeof v !== "string" || typeof e !== "number") return null;
    if (!/^[0-9a-f-]{36}$/.test(u) || !/^\d{1,19}$/.test(v) || e <= nowSeconds) return null;
    return { userId: u, sessionVersion: v, expiresAt: e };
  } catch {
    return null;
  }
}

type CsrfSubject = Pick<SessionClaims, "userId" | "sessionVersion">;

/** CSRF token bound to the account and its current session version (rotates on logout/revocation). */
export function csrfToken(subject: CsrfSubject, secret: string): string {
  return mac(secret, "csrf", `${subject.userId}:${subject.sessionVersion}`).toString("base64url");
}

export function csrfMatches(
  given: string | undefined,
  subject: CsrfSubject,
  secret: string,
): boolean {
  return (
    given !== undefined && sameBytes(Buffer.from(given), Buffer.from(csrfToken(subject, secret)))
  );
}

/** Signs a short-lived value (e.g. OIDC state) for an HttpOnly cookie. */
export function signValue(value: string, secret: string): string {
  return `${Buffer.from(value).toString("base64url")}.${mac(secret, "value", value).toString("base64url")}`;
}

export function verifyValue(token: string | undefined, secret: string): string | null {
  if (!token) return null;
  const [data = "", sig = "", extra] = token.split(".");
  if (extra !== undefined) return null;
  const value = Buffer.from(data, "base64url").toString("utf8");
  return sameBytes(Buffer.from(sig, "base64url"), mac(secret, "value", value)) ? value : null;
}
