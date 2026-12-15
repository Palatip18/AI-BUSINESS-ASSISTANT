import { createHash, randomBytes } from "node:crypto";
import type { TenantTx } from "../database/prisma.service.js";

/**
 * FR-08.08 LINE account linking for report recipients.
 *
 * The signed-in member asks for a short-lived single-use code, then sends `LINK <code>` to the store's OA.
 * The verified webhook event carries the LINE userId, which is the only identity evidence accepted: a manually
 * entered userId stays PENDING until it equals that identity. `STOP` opts the sender out.
 */
export const LINK_TTL_MS = 15 * 60_000;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no look-alike characters

const hashCode = (code: string) => new Uint8Array(createHash("sha256").update(code).digest());

export function newLinkCode(): { code: string; hash: Uint8Array<ArrayBuffer>; expiresAt: Date } {
  const bytes = randomBytes(10);
  const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return { code, hash: hashCode(code), expiresAt: new Date(Date.now() + LINK_TTL_MS) };
}

/** Returns true when the text was a linking command (the event is then not a customer message). */
export async function handleLinkCommand(
  tx: TenantTx,
  p: { merchantId: string; channelId: string; revision: number; lineUserId: string; text: string },
): Promise<boolean> {
  const text = p.text.trim();
  if (/^stop$/i.test(text)) {
    const n = await tx.reportRecipient.updateMany({
      where: {
        merchantId: p.merchantId,
        channelId: p.channelId,
        lineUserId: p.lineUserId,
        disabledAt: null,
      },
      data: { status: "DISABLED", disabledAt: new Date() },
    });
    return n.count > 0;
  }
  const m = /^link\s+([A-Za-z0-9]{10})$/i.exec(text);
  if (!m) return false;
  const hash = hashCode(m[1]!.toUpperCase());
  const row = await tx.reportRecipient.findFirst({
    where: {
      merchantId: p.merchantId,
      channelId: p.channelId,
      linkNonceHash: hash,
      linkUsedAt: null,
      disabledAt: null,
      linkExpiresAt: { gt: new Date() },
    },
    select: { id: true, lineUserId: true, member: { select: { revokedAt: true } } },
  });
  if (!row) return true; // unknown/expired/used code: consumed as a command, nothing is learned by the sender
  // Single use whatever the outcome.
  await tx.reportRecipient.update({
    where: { id: row.id },
    data: { linkUsedAt: new Date(), linkNonceHash: null },
  });
  if (row.lineUserId !== p.lineUserId || row.member.revokedAt) return true; // stays PENDING
  await tx.reportRecipient.update({
    where: { id: row.id },
    data: {
      status: "VERIFIED",
      consentedAt: new Date(),
      verifiedAt: new Date(),
      verifiedChannelRevision: p.revision,
    },
  });
  return true;
}
