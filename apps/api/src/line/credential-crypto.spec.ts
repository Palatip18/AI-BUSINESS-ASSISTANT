import { randomBytes } from "node:crypto";
import { type CredentialAad, CredentialKeyring } from "./credential-crypto.js";

const k1 = randomBytes(32).toString("base64");
const k2 = randomBytes(32).toString("base64");
const aad: CredentialAad = {
  merchantId: "m-a",
  channelId: "c-a",
  kind: "CHANNEL_SECRET",
  revision: 1,
};

describe("CredentialKeyring (AES-256-GCM, SEC-11 / AC-30)", () => {
  const ring = new CredentialKeyring(`v1:${k1}`, "v1");

  it("round-trips and never stores plaintext in the ciphertext", () => {
    const enc = ring.encrypt("synthetic-secret-value", aad);
    expect(enc.nonce).toHaveLength(12);
    expect(enc.authTag).toHaveLength(16);
    expect(Buffer.from(enc.ciphertext).toString("utf8")).not.toContain("synthetic");
    expect(ring.decrypt(enc, aad)).toBe("synthetic-secret-value");
  });

  it("uses a fresh nonce for every encryption", () => {
    const a = ring.encrypt("same", aad);
    const b = ring.encrypt("same", aad);
    expect(Buffer.from(a.nonce).equals(Buffer.from(b.nonce))).toBe(false);
    expect(Buffer.from(a.ciphertext).equals(Buffer.from(b.ciphertext))).toBe(false);
  });

  it.each([
    ["another store", { ...aad, merchantId: "m-b" }],
    ["another channel", { ...aad, channelId: "c-b" }],
    ["another credential kind", { ...aad, kind: "CHANNEL_ACCESS_TOKEN" as const }],
    ["another revision", { ...aad, revision: 2 }],
  ])("rejects a ciphertext moved to %s (AAD binding)", (_name, other) => {
    const enc = ring.encrypt("secret", aad);
    expect(() => ring.decrypt(enc, other)).toThrow();
  });

  it("rejects modified ciphertext, tag or nonce and the wrong key (fail closed)", () => {
    const enc = ring.encrypt("secret", aad);
    const flip = (b: Uint8Array) => {
      const c = new Uint8Array(b);
      c[0] = (c[0] ?? 0) ^ 1;
      return c;
    };
    expect(() => ring.decrypt({ ...enc, ciphertext: flip(enc.ciphertext) }, aad)).toThrow();
    expect(() => ring.decrypt({ ...enc, authTag: flip(enc.authTag) }, aad)).toThrow();
    expect(() => ring.decrypt({ ...enc, nonce: flip(enc.nonce) }, aad)).toThrow();
    const other = new CredentialKeyring(`v1:${k2}`, "v1");
    expect(() => other.decrypt(enc, aad)).toThrow();
    expect(() => ring.decrypt({ ...enc, keyVersion: "v9" }, aad)).toThrow("not available");
  });

  it("supports rotation: old versions stay readable while new data uses the active key", () => {
    const old = ring.encrypt("secret", aad);
    const rotated = new CredentialKeyring(`v1:${k1},v2:${k2}`, "v2");
    expect(rotated.decrypt(old, aad)).toBe("secret");
    expect(rotated.encrypt("secret", aad).keyVersion).toBe("v2");
  });

  it("rejects malformed key configuration", () => {
    expect(() => new CredentialKeyring("v1:short", "v1")).toThrow();
    expect(() => new CredentialKeyring(`v1:${k1}`, "v2")).toThrow();
    expect(() => ring.encrypt("", aad)).toThrow();
  });
});
