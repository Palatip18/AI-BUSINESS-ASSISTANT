import { SIM_LABEL } from "@/lib/wallet";

export function SimBanner() {
  return (
    <p
      role="note"
      className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm font-medium"
    >
      {SIM_LABEL}
    </p>
  );
}
