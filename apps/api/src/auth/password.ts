import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const argon2Async = promisify(argon2);

interface Argon2Params {
  memory: number;
  passes: number;
  parallelism: number;
  tagLength: number;
}

// OWASP Password Storage Cheat Sheet: Argon2id, m=19 MiB, t=2, p=1.
const PARAMS: Argon2Params = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };

const derive = (password: string, salt: Buffer, p: Argon2Params) =>
  argon2Async("argon2id", { message: password, nonce: salt, ...p });

const b64 = (b: Buffer) => b.toString("base64").replace(/=+$/, "");

/** Returns a PHC-format Argon2id hash with a unique random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, PARAMS);
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(salt)}$${b64(hash)}`;
}

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** Verifies a password against a stored PHC hash in constant time. Unknown formats never match. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const m = PHC.exec(stored);
  if (!m) return false;
  const [, mem, t, p, saltB64, hashB64] = m;
  const expected = Buffer.from(hashB64 ?? "", "base64");
  const actual = await derive(password, Buffer.from(saltB64 ?? "", "base64"), {
    memory: Number(mem),
    passes: Number(t),
    parallelism: Number(p),
    tagLength: expected.length,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

let dummyHash: Promise<string> | undefined;
/** A real hash of a random password, verified when an account does not exist so timing stays similar. */
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(24).toString("base64"));
  return dummyHash;
}
