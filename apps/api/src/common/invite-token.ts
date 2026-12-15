import { createHash, randomBytes } from "node:crypto";

/** Invitation tokens: 32 random bytes shown once; only the SHA-256 digest is stored (unique, indexed). */
export function newInviteToken(): { token: string; hash: Uint8Array<ArrayBuffer> } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(createHash("sha256").update(token, "utf8").digest());
}

export const INVITE_TTL_MS = 72 * 3600 * 1000;
