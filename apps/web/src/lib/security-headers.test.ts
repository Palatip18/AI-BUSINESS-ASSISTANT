import { describe, expect, it } from "vitest";
import { buildCsp, newNonce, securityHeaders } from "./security-headers";

describe("newNonce", () => {
  it("returns base64 of 16 random bytes", () => {
    const nonce = newNonce();
    expect(atob(nonce)).toHaveLength(16);
  });

  it("returns a different nonce on each call", () => {
    expect(newNonce()).not.toBe(newNonce());
  });
});

describe("buildCsp", () => {
  const nonce = "dGVzdC1ub25jZS0xMjM0";

  it.each(["default-src 'self'", "base-uri 'self'", "form-action 'self'"])(
    "restricts %s in both runtime modes",
    (directive) => {
      for (const dev of [false, true]) {
        expect(buildCsp({ nonce, dev }).split("; ")).toContain(directive);
      }
    },
  );

  it("includes the nonce and strict-dynamic in script-src", () => {
    const csp = buildCsp({ nonce, dev: false });
    const scriptSrc = csp.split("; ").find((directive) => directive.startsWith("script-src"));

    expect(scriptSrc).toContain(`'nonce-${nonce}'`);
    expect(scriptSrc).toContain("'strict-dynamic'");
  });

  it("never includes unsafe-inline in script-src", () => {
    for (const dev of [false, true]) {
      const csp = buildCsp({ nonce, dev });
      const scriptSrc = csp.split("; ").find((directive) => directive.startsWith("script-src"));

      expect(scriptSrc).toBeDefined();
      expect(scriptSrc).not.toContain("'unsafe-inline'");
    }
  });

  it("includes unsafe-eval and ws: wss: only in dev", () => {
    const devCsp = buildCsp({ nonce, dev: true });
    const prodCsp = buildCsp({ nonce, dev: false });

    expect(devCsp).toContain("'unsafe-eval'");
    expect(devCsp.split("; ").find((directive) => directive.startsWith("connect-src"))).toContain(
      "ws: wss:",
    );
    expect(prodCsp).not.toContain("'unsafe-eval'");
    expect(
      prodCsp.split("; ").find((directive) => directive.startsWith("connect-src")),
    ).not.toContain("ws:");
    expect(
      prodCsp.split("; ").find((directive) => directive.startsWith("connect-src")),
    ).not.toContain("wss:");
  });

  it("always includes frame-ancestors 'none' and object-src 'none'", () => {
    for (const dev of [false, true]) {
      const csp = buildCsp({ nonce, dev });
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
    }
  });
});

describe("securityHeaders", () => {
  it.each([
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
  ])("preserves the %s protection in all modes", (key, value) => {
    for (const dev of [false, true]) {
      for (const production of [false, true]) {
        expect(securityHeaders({ dev, production })).toContainEqual({ key, value });
      }
    }
  });
  it("does not include Content-Security-Policy", () => {
    for (const production of [false, true]) {
      const keys = securityHeaders({ dev: !production, production }).map((header) => header.key);
      expect(keys).not.toContain("Content-Security-Policy");
    }
  });

  it("includes HSTS only in production", () => {
    const prodKeys = securityHeaders({ dev: false, production: true }).map((header) => header.key);
    const devKeys = securityHeaders({ dev: true, production: false }).map((header) => header.key);

    expect(prodKeys).toContain("Strict-Transport-Security");
    expect(devKeys).not.toContain("Strict-Transport-Security");
  });

  it("includes X-Frame-Options DENY and nosniff", () => {
    const headers = securityHeaders({ dev: false, production: true });

    expect(headers).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
    expect(headers).toContainEqual({ key: "X-Content-Type-Options", value: "nosniff" });
  });

  it("has no duplicate keys", () => {
    for (const production of [false, true]) {
      const keys = securityHeaders({ dev: !production, production }).map((header) => header.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
