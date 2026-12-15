import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encryption of per-store LINE credentials at rest (SEC-11, AC-30).
 * - AES-256-GCM (Node standard library), 96-bit random nonce per encryption, 128-bit tag.
 * - Key material comes only from backend secrets (env), never from the database or its backups.
 * - AAD binds the ciphertext to store, channel, credential kind and configuration revision, so a row copied to
 *   another store/channel/kind/revision fails authentication.
 * - Any failure throws (fail closed). Plaintext is never logged or returned by any API.
 * Nonce uniqueness: random 96-bit nonces plus the database UNIQUE(key_version, nonce) as a second defense.
 */

export type CredentialKind = "CHANNEL_SECRET" | "CHANNEL_ACCESS_TOKEN";

export interface CredentialAad {
  merchantId: string;
  channelId: string;
  kind: CredentialKind;
  revision: number;
}

export interface EncryptedCredential {
  ciphertext: Uint8Array<ArrayBuffer>;
  nonce: Uint8Array<ArrayBuffer>;
  authTag: Uint8Array<ArrayBuffer>;
  keyVersion: string;
}

export class CredentialKeyring {
  private readonly keys: Map<string, Buffer>;

  /**
   * @param spec comma-separated `version:base64key` entries (each key exactly 32 bytes)
   * @param active version used for new encryptions; older versions remain readable for rotation
   */
  constructor(
    spec: string,
    readonly active: string,
  ) {
    this.keys = new Map();
    for (const part of spec
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)) {
      const i = part.indexOf(":");
      const version = part.slice(0, i);
      const key = Buffer.from(part.slice(i + 1), "base64");
      if (i <= 0 || !/^[A-Za-z0-9_-]{1,32}$/.test(version) || key.length !== 32) {
        throw new Error("invalid credential key entry");
      }
      this.keys.set(version, key);
    }
    if (!this.keys.has(active)) throw new Error("active credential key version is not configured");
  }

  private key(version: string): Buffer {
    const key = this.keys.get(version);
    if (!key) throw new Error("credential key version not available");
    return key;
  }

  static aad(a: CredentialAad): Buffer {
    return Buffer.from(
      `aba-line-credential:v1|${a.merchantId}|${a.channelId}|${a.kind}|${a.revision}`,
      "utf8",
    );
  }

  encrypt(plaintext: string, aad: CredentialAad): EncryptedCredential {
    if (plaintext.length === 0) throw new Error("empty credential");
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(this.active), nonce, {
      authTagLength: 16,
    });
    cipher.setAAD(CredentialKeyring.aad(aad));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return {
      ciphertext: new Uint8Array(ciphertext),
      nonce: new Uint8Array(nonce),
      authTag: new Uint8Array(cipher.getAuthTag()),
      keyVersion: this.active,
    };
  }

  decrypt(
    row: { ciphertext: Uint8Array; nonce: Uint8Array; authTag: Uint8Array; keyVersion: string },
    aad: CredentialAad,
  ): string {
    if (row.nonce.length !== 12 || row.authTag.length !== 16)
      throw new Error("malformed credential");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key(row.keyVersion),
      Buffer.from(row.nonce),
      { authTagLength: 16 },
    );
    decipher.setAAD(CredentialKeyring.aad(aad));
    decipher.setAuthTag(Buffer.from(row.authTag));
    return Buffer.concat([decipher.update(Buffer.from(row.ciphertext)), decipher.final()]).toString(
      "utf8",
    );
  }
}
