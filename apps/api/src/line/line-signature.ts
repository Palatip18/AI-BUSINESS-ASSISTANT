import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Matches canonical, padded standard base64. HMAC-SHA256 signatures are
 * 32 bytes, which is 44 base64 characters including the trailing "=".
 */
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function decodeBase64Signature(value: string): Buffer | undefined {
  if (value.length === 0 || value.length % 4 !== 0) {
    return undefined;
  }

  if (!BASE64_PATTERN.test(value)) {
    return undefined;
  }

  const decoded = Buffer.from(value, "base64");

  // Buffer.from(..., 'base64') is permissive. Re-encoding rejects
  // non-canonical input while still keeping the comparison byte-based.
  if (decoded.toString("base64") !== value) {
    return undefined;
  }

  return decoded;
}

/**
 * Verifies a LINE Messaging API signature against the exact raw request body.
 */
export function verifyLineSignature(
  rawBody: Buffer,
  channelSecret: string,
  signature: string | undefined,
): boolean {
  if (typeof channelSecret !== "string" || channelSecret.length === 0) {
    return false;
  }

  if (typeof signature !== "string" || signature.length === 0) {
    return false;
  }

  const provided = decodeBase64Signature(signature);
  if (provided === undefined) {
    return false;
  }

  try {
    const expected = createHmac("sha256", channelSecret).update(rawBody).digest();

    if (provided.length !== expected.length) {
      return false;
    }

    return timingSafeEqual(provided, expected);
  } catch {
    return false;
  }
}

/**
 * Computes the base64 HMAC-SHA256 signature for a raw request body.
 * Intended for tests and simulators.
 */
export function signLineBody(rawBody: Buffer, channelSecret: string): string {
  return createHmac("sha256", channelSecret).update(rawBody).digest("base64");
}
