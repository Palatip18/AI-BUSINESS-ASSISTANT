import {
  csrfMatches,
  csrfToken,
  signSession,
  signValue,
  verifySession,
  verifyValue,
} from "./session-token.js";

const secret = "s".repeat(48);
const claims = {
  userId: "00000000-0000-4000-8000-000000000001",
  sessionVersion: "9007199254740993",
  expiresAt: 2000,
};

describe("session token", () => {
  it("round-trips claims, keeping a bigint session version exact", () => {
    expect(verifySession(signSession(claims, secret), secret, 1000)).toEqual(claims);
  });

  it("rejects expired, tampered, foreign-key and malformed tokens", () => {
    const token = signSession(claims, secret);
    const [payload = "", sig = ""] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ u: claims.userId, v: "10", e: 9999 })).toString(
      "base64url",
    );
    expect(verifySession(token, secret, 2000)).toBeNull();
    expect(verifySession(`${forged}.${sig}`, secret, 1000)).toBeNull();
    expect(verifySession(token, "t".repeat(48), 1000)).toBeNull();
    expect(verifySession(payload, secret, 1000)).toBeNull();
    expect(verifySession(`${payload}.${sig}.x`, secret, 1000)).toBeNull();
    expect(verifySession(undefined, secret, 1000)).toBeNull();
  });

  it("binds CSRF tokens to the session version", () => {
    const t = csrfToken(claims, secret);
    expect(csrfMatches(t, claims, secret)).toBe(true);
    expect(csrfMatches(t, { ...claims, sessionVersion: "1" }, secret)).toBe(false);
    expect(csrfMatches(undefined, claims, secret)).toBe(false);
  });

  it("signs short-lived values and rejects tampering", () => {
    const signed = signValue("state-123", secret);
    expect(verifyValue(signed, secret)).toBe("state-123");
    expect(verifyValue(signed.replace(/^./, "x"), secret)).toBeNull();
    expect(verifyValue(signed, "t".repeat(48))).toBeNull();
  });
});
