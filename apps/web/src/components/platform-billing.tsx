"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field, selectClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/api";
import { bahtToSatang, formatDate } from "@/lib/format";
import { bahtText, CATEGORY_LABELS } from "@/lib/wallet";

export type PendingTopup = {
  id: string;
  storeId: string;
  storeName: string;
  amountMinor: number;
  hasEvidence: boolean;
  createdAt: string;
};

export function PlatformBilling({
  topups,
  csrfToken,
}: {
  topups: PendingTopup[];
  csrfToken: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(path: string, body: unknown, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendJson("POST", path, body, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return false;
    }
    setNotice(done);
    router.refresh();
    return true;
  }

  async function review(t: PendingTopup, approve: boolean) {
    const verb = approve ? "อนุมัติ" : "ปฏิเสธ";
    const ask = `${verb}การเติมเครดิตจำลอง ${bahtText(t.amountMinor)} บาท ของ ${t.storeName} ใช่หรือไม่`;
    if (!window.confirm(ask)) return;
    await run(`/platform/billing/topups/${t.id}/review`, { approve }, `${verb}รายการแล้ว`);
  }

  async function publishRate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const provider = String(f.get("provider") ?? "").trim();
    const model = String(f.get("model") ?? "").trim();
    const unit = String(f.get("unit") ?? "").trim();
    const unitsPerPrice = Number(f.get("unitsPerPrice"));
    const priceMinor = bahtToSatang(String(f.get("price") ?? ""));
    const when = String(f.get("effectiveFrom") ?? "");
    const effective = when ? new Date(when) : null;
    if (!provider || !model || !unit) return setError("กรุณากรอกผู้ให้บริการ โมเดล และหน่วย");
    if (!Number.isInteger(unitsPerPrice) || unitsPerPrice < 1)
      return setError("จำนวนหน่วยต่อราคาต้องเป็นจำนวนเต็มตั้งแต่ 1");
    if (priceMinor === null) return setError("ราคาไม่ถูกต้อง");
    if (!effective || Number.isNaN(effective.getTime())) return setError("กรุณาเลือกวันเวลาที่มีผล");
    const ok = await run(
      "/platform/billing/rates",
      {
        provider,
        model,
        category: String(f.get("category")),
        unit,
        unitsPerPrice,
        priceMinor,
        effectiveFrom: effective.toISOString(),
      },
      "ประกาศอัตราค่าบริการแล้ว",
    );
    if (ok) form.reset();
  }

  return (
    <div className="flex flex-col gap-8">
      <div aria-live="polite">
        {notice && (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            {notice}
          </p>
        )}
        <ErrorText message={error} />
      </div>

      <section aria-labelledby="pending-h" className="flex flex-col gap-3">
        <h2 id="pending-h" className="text-lg font-medium">
          คำขอเติมเครดิตแบบโอนจำลองที่รออนุมัติ
        </h2>
        {topups.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีรายการที่รออนุมัติ</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {topups.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"
              >
                <span>
                  {t.storeName} · {bahtText(t.amountMinor)} บาท · {formatDate(t.createdAt)} ·{" "}
                  {t.hasEvidence ? "มีหลักฐาน" : "ไม่มีหลักฐาน"}
                </span>
                <span className="flex gap-2">
                  <Button type="button" disabled={busy} onClick={() => review(t, true)}>
                    อนุมัติ
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => review(t, false)}
                  >
                    ปฏิเสธ
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="rate-h" className="flex flex-col gap-3">
        <h2 id="rate-h" className="text-lg font-medium">
          ประกาศอัตราค่าบริการ (เวอร์ชันใหม่)
        </h2>
        <form method="post" onSubmit={publishRate} className="grid gap-3 sm:grid-cols-2">
          <Field id="provider" label="ผู้ให้บริการ" required />
          <Field id="model" label="โมเดล" required />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="category" className="text-sm font-medium">
              ประเภทบริการ
            </label>
            <select id="category" name="category" className={selectClass}>
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <Field id="unit" label="หน่วย (เช่น token)" required />
          <Field
            id="unitsPerPrice"
            label="จำนวนหน่วยต่อราคา"
            type="number"
            min={1}
            step={1}
            required
          />
          <Field id="price" label="ราคา (บาท)" inputMode="decimal" required />
          <Field id="effectiveFrom" label="มีผลตั้งแต่" type="datetime-local" required />
          <Button type="submit" disabled={busy} className="w-fit self-end">
            ประกาศอัตรา
          </Button>
        </form>
      </section>
    </div>
  );
}
