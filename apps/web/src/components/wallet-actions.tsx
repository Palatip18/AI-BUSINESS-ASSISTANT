"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ErrorText, Field, selectClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/api";
import { bahtToSatang, formatDate } from "@/lib/format";
import {
  bahtText,
  label,
  TOPUP_MODE_LABELS,
  TOPUP_STATE_LABELS,
  validTopupSatang,
} from "@/lib/wallet";

export type Topup = {
  id: string;
  mode: string;
  amountMinor: number;
  state: string;
  createdAt: string;
  reviewedAt?: string | null;
  qrPayload?: string | null;
};

function useAction(csrfToken: string) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(
    method: "POST" | "PUT",
    path: string,
    body: unknown,
    done: (d: unknown) => string,
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendJson(method, path, body, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return false;
    }
    setNotice(done(res.data));
    router.refresh();
    return true;
  }
  return { run, error, notice, busy, setError };
}

export function WalletActions({
  topups,
  slipCheck,
  csrfToken,
}: {
  topups: Topup[];
  slipCheck: boolean;
  csrfToken: string;
}) {
  const a = useAction(csrfToken);
  // One idempotency key per distinct request; a retry reuses it, a changed request gets a new one.
  const keys = useRef(new Map<string, string>());
  const keyFor = (request: string) => {
    let k = keys.current.get(request);
    if (!k) {
      k = crypto.randomUUID();
      keys.current.set(request, k);
    }
    return k;
  };

  async function createTopup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const mode = String(f.get("mode") ?? "SIMULATED_QR");
    const amountMinor = bahtToSatang(String(f.get("amount") ?? ""));
    if (!validTopupSatang(amountMinor))
      return a.setError("จำนวนเงินต้องอยู่ระหว่าง 1.00 ถึง 100,000.00 บาท");
    const request = `topup:${mode}:${amountMinor}`;
    const ok = await a.run(
      "POST",
      "/wallet/topups",
      { mode, amountMinor, idempotencyKey: keyFor(request) },
      () =>
        mode === "SIMULATED_QR"
          ? "สร้างรายการเติมเครดิตจำลองแล้ว กดจำลองการสแกนจ่ายด้านล่าง"
          : "ส่งคำขอเติมเครดิตจำลองแล้ว รอแพลตฟอร์มอนุมัติ",
    );
    if (ok) {
      // A later identical request is a new top-up, so it must get a fresh key.
      keys.current.delete(request);
      form.reset();
    }
  }

  async function simulate(id: string) {
    await a.run("POST", `/wallet/topups/${id}/simulate-qr-payment`, undefined, (d) =>
      (d as { result?: string } | null)?.result === "ALREADY_SETTLED"
        ? "รายการนี้ถูกชำระแล้ว ยอดไม่เปลี่ยน"
        : "จำลองการชำระสำเร็จ เครดิตถูกเพิ่มแล้ว",
    );
  }

  async function toggleSlip() {
    await a.run("PUT", "/wallet/addons/slip-check", { enabled: !slipCheck }, () =>
      slipCheck ? "ปิดบริการตรวจสลิปแล้ว" : "เปิดบริการตรวจสลิปแล้ว",
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div aria-live="polite">
        {a.notice && (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            {a.notice}
          </p>
        )}
        <ErrorText message={a.error} />
      </div>

      <section aria-labelledby="topup-h" className="flex flex-col gap-3">
        <h2 id="topup-h" className="text-lg font-medium">
          เติมเครดิตจำลอง
        </h2>
        <form method="post" onSubmit={createTopup} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mode" className="text-sm font-medium">
              วิธีเติมเครดิต
            </label>
            <select id="mode" name="mode" defaultValue="SIMULATED_QR" className={selectClass}>
              <option value="SIMULATED_QR">{TOPUP_MODE_LABELS.SIMULATED_QR}</option>
              <option value="SIMULATED_TRANSFER">{TOPUP_MODE_LABELS.SIMULATED_TRANSFER}</option>
            </select>
          </div>
          <Field
            id="amount"
            label="จำนวนเงิน (บาท)"
            inputMode="decimal"
            placeholder="100.00"
            required
          />
          <Button type="submit" disabled={a.busy}>
            สร้างรายการเติมเครดิต
          </Button>
        </form>
      </section>

      <section aria-labelledby="topups-h" className="flex flex-col gap-3">
        <h2 id="topups-h" className="text-lg font-medium">
          รายการเติมเครดิต
        </h2>
        {topups.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีรายการเติมเครดิต</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {topups.map((t) => (
              <li key={t.id} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {label(TOPUP_MODE_LABELS, t.mode)} · {bahtText(t.amountMinor)} บาท
                  </span>
                  <span className="text-muted-foreground">
                    {label(TOPUP_STATE_LABELS, t.state)} · {formatDate(t.createdAt)}
                  </span>
                </div>
                {t.mode === "SIMULATED_QR" && t.state === "PENDING" && (
                  <>
                    {t.qrPayload && (
                      <div className="rounded-lg border border-dashed p-3">
                        <p className="text-xs font-medium">QR จำลอง — สแกนจ่ายจริงไม่ได้</p>
                        <code className="mt-1 block font-mono text-xs break-all">
                          {t.qrPayload}
                        </code>
                      </div>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={a.busy}
                      onClick={() => simulate(t.id)}
                      className="w-fit"
                    >
                      จำลองการสแกนจ่าย (ไม่ใช่เงินจริง)
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="slip-h" className="flex flex-col gap-3">
        <h2 id="slip-h" className="text-lg font-medium">
          บริการเสริม: ตรวจสลิป
        </h2>
        <p className="text-sm text-muted-foreground">
          เป็นบริการเสริมที่คิดค่าบริการจากเครดิต ขณะนี้ยังไม่ได้เชื่อมต่อผู้ให้บริการตรวจสลิป สถานะปัจจุบัน:{" "}
          {slipCheck ? "เปิด" : "ปิด"}
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={a.busy}
          onClick={toggleSlip}
          className="w-fit"
        >
          {slipCheck ? "ปิดบริการตรวจสลิป" : "เปิดบริการตรวจสลิป"}
        </Button>
      </section>
    </div>
  );
}
