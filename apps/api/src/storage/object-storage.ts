import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

/**
 * Private object storage port (SEC-06). Objects are never public; the API streams them after authorization.
 * Implementations: LocalObjectStorage (development/test, label LOCAL) and Cloudflare R2 (when the Owner
 * provides credentials; not configured in this environment).
 */
export interface ObjectStorage {
  readonly kind: "LOCAL" | "R2";
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

export const OBJECT_STORAGE = Symbol("OBJECT_STORAGE");

const KEY = /^[0-9a-f-]{36}\/[a-z]+\/[0-9a-f-]{36}$/;

export class LocalObjectStorage implements ObjectStorage {
  readonly kind = "LOCAL" as const;
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    if (!KEY.test(key)) throw new Error("invalid object key");
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) throw new Error("invalid object key");
    return full;
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    const file = this.path(key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

/** Allowed evidence types, identified by content signature (not by name or client-declared type). */
export function sniffEvidenceType(
  bytes: Buffer,
): "image/png" | "image/jpeg" | "image/webp" | "application/pdf" | null {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
