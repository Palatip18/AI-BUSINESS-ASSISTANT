import { createHash } from "node:crypto";

export interface QuoteLine {
  variantId: string;
  sku: string;
  unitPriceMinor: bigint;
  qty: number;
}

export interface ShippingSettings {
  /** null = the store has not configured shipping: the order cannot be confirmed (FR-06.01). */
  shippingFeeMinor: bigint | null;
  /** null = no free-shipping threshold. */
  freeShippingMinSubtotalMinor: bigint | null;
}

export interface Quote {
  subtotalMinor: bigint;
  /** null when shipping is not configured. */
  shippingMinor: bigint | null;
  /** subtotal + shipping; equals subtotal while shipping is unknown. */
  totalMinor: bigint;
  /** sha256 over the order identity, version, lines and amounts: what the customer/staff confirms. */
  summaryHash: string;
}

/**
 * BR-02 / FR-06.01: total = Σ(qty × recorded unit price) + the store's per-order shipping fee, waived when the
 * merchandise subtotal is at least the configured threshold. Integer minor units only; no promotions or tax.
 */
export function computeQuote(
  orderId: string,
  version: number,
  lines: QuoteLine[],
  s: ShippingSettings,
): Quote {
  const subtotalMinor = lines.reduce((sum, l) => sum + l.unitPriceMinor * BigInt(l.qty), 0n);
  let shippingMinor: bigint | null = null;
  if (s.shippingFeeMinor !== null) {
    const free =
      s.freeShippingMinSubtotalMinor !== null && subtotalMinor >= s.freeShippingMinSubtotalMinor;
    shippingMinor = free ? 0n : s.shippingFeeMinor;
  }
  const totalMinor = subtotalMinor + (shippingMinor ?? 0n);
  const canonical = JSON.stringify({
    orderId,
    version,
    lines: [...lines]
      .sort((a, b) => a.variantId.localeCompare(b.variantId))
      .map((l) => [l.variantId, l.sku, l.unitPriceMinor.toString(), l.qty]),
    shipping: shippingMinor === null ? null : shippingMinor.toString(),
    total: totalMinor.toString(),
  });
  const summaryHash = createHash("sha256").update(canonical).digest("hex");
  return { subtotalMinor, shippingMinor, totalMinor, summaryHash };
}
