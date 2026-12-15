/**
 * Credit charge for a number of billable units at a captured rate, rounded UP to a whole minor unit.
 * price is `unitPriceMinor` per `unitsPerPrice` units (e.g. 15 satang per 1,000 tokens).
 * Non-positive units cost nothing. All values are bigint (exact; no floating point).
 */
export function chargeFor(units: bigint, unitPriceMinor: bigint, unitsPerPrice: bigint): bigint {
  if (unitsPerPrice <= 0n) throw new RangeError("unitsPerPrice must be positive");
  if (unitPriceMinor < 0n) throw new RangeError("unitPriceMinor must not be negative");
  if (units <= 0n) return 0n;
  return (units * unitPriceMinor + unitsPerPrice - 1n) / unitsPerPrice;
}
