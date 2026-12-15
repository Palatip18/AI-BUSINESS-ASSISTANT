"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/api";
import { bahtToSatang, satangToBaht } from "@/lib/format";

export type StoreSettings = {
  storeName: string;
  holdMinutes: number;
  salesPolicy: string | null;
  paymentPolicy: string | null;
  shippingPolicy: string | null;
  shippingFeeMinor: number | null;
  freeShippingMinSubtotalMinor: number | null;
  bankInstruction: string | null;
  aiEnabled: boolean;
};

const textareaClass =
  "min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function TextArea({
  id,
  label,
  defaultValue,
}: {
  id: string;
  label: string;
  defaultValue: string | null;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        name={id}
        defaultValue={defaultValue ?? ""}
        maxLength={2000}
        className={textareaClass}
      />
    </div>
  );
}

export function SettingsForm({
  settings: s,
  canEdit,
  csrfToken,
}: {
  settings: StoreSettings;
  canEdit: boolean;
  csrfToken: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setSaved(false);
    const money = (key: string, label: string): number | null | undefined => {
      const raw = String(f.get(key) ?? "").trim();
      if (raw === "") return null;
      const v = bahtToSatang(raw);
      if (v === null) setError(`${label}ต้องเป็นจำนวนเงินบาท ทศนิยมไม่เกิน 2 ตำแหน่ง`);
      return v ?? undefined;
    };
    const fee = money("shippingFee", "ค่าจัดส่ง");
    const free = money("freeShippingMin", "ยอดขั้นต่ำส่งฟรี");
    if (fee === undefined || free === undefined) return;
    if (free !== null && fee === null) {
      setError("ต้องกำหนดค่าจัดส่งก่อนจึงจะตั้งยอดขั้นต่ำส่งฟรีได้");
      return;
    }
    const hold = Number(f.get("holdMinutes"));
    if (!Number.isInteger(hold) || hold < 5 || hold > 120) {
      setError("เวลาจองสินค้าต้องอยู่ระหว่าง 5–120 นาที");
      return;
    }
    const text = (k: string) => String(f.get(k) ?? "").trim() || null;
    setBusy(true);
    setError(null);
    const res = await sendJson(
      "PUT",
      "/store/settings",
      {
        storeName: String(f.get("storeName") ?? "").trim(),
        holdMinutes: hold,
        salesPolicy: text("salesPolicy"),
        paymentPolicy: text("paymentPolicy"),
        shippingPolicy: text("shippingPolicy"),
        shippingFeeMinor: fee,
        freeShippingMinSubtotalMinor: free,
        bankInstruction: text("bankInstruction"),
      },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 403 ? "เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขได้" : res.message);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4 sm:max-w-xl">
      {!canEdit && (
        <p className="text-sm text-muted-foreground">คุณดูได้อย่างเดียว เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขได้</p>
      )}
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <Field id="storeName" label="ชื่อร้าน" defaultValue={s.storeName} required maxLength={100} />
        <Field
          id="holdMinutes"
          label="เวลาจองสินค้า (นาที, 5–120)"
          type="number"
          min={5}
          max={120}
          step={1}
          defaultValue={s.holdMinutes}
          required
        />
        <Field
          id="shippingFee"
          label="ค่าจัดส่ง (บาท)"
          inputMode="decimal"
          defaultValue={s.shippingFeeMinor === null ? "" : satangToBaht(s.shippingFeeMinor)}
        />
        <p className="-mt-2 text-xs text-muted-foreground">
          เว้นว่าง = ยังไม่ได้ตั้งค่า (จะยืนยันออเดอร์ไม่ได้จนกว่าจะกำหนดค่าจัดส่ง), 0 = ส่งฟรี
        </p>
        <Field
          id="freeShippingMin"
          label="ยอดขั้นต่ำส่งฟรี (บาท)"
          inputMode="decimal"
          defaultValue={
            s.freeShippingMinSubtotalMinor === null
              ? ""
              : satangToBaht(s.freeShippingMinSubtotalMinor)
          }
        />
        <p className="-mt-2 text-xs text-muted-foreground">เว้นว่าง = ไม่เปิดใช้ ต้องกำหนดค่าจัดส่งก่อน</p>
        <TextArea id="salesPolicy" label="นโยบายการขาย" defaultValue={s.salesPolicy} />
        <TextArea id="paymentPolicy" label="นโยบายการชำระเงิน" defaultValue={s.paymentPolicy} />
        <TextArea id="shippingPolicy" label="นโยบายการจัดส่ง" defaultValue={s.shippingPolicy} />
        <TextArea
          id="bankInstruction"
          label="วิธีโอนเงิน / บัญชีธนาคาร"
          defaultValue={s.bankInstruction}
        />
      </fieldset>
      <p className="text-sm text-muted-foreground">
        AI ตอบลูกค้า: {s.aiEnabled ? "เปิดใช้งาน" : "ปิดอยู่"}
      </p>
      <ErrorText message={error} />
      {saved && (
        <p role="status" className="text-sm text-green-700">
          บันทึกแล้ว
        </p>
      )}
      {canEdit && (
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "กำลังบันทึก..." : "บันทึก"}
        </Button>
      )}
    </form>
  );
}
