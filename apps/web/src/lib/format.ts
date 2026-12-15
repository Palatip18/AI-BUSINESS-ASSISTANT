/** Parse a baht string (up to 2 decimals) into integer satang using string math. Returns null if invalid. */
export function bahtToSatang(input: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
}

/** Integer satang to a plain baht string with 2 decimals, e.g. 5000 -> "50.00". */
export function satangToBaht(satang: number): string {
  const whole = Math.trunc(satang / 100);
  return `${whole}.${String(satang % 100).padStart(2, "0")}`;
}

/** Allow only same-site relative paths for post-login redirects. */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\"))
    return fallback;
  return next;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });
}
