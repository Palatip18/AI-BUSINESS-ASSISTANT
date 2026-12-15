"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ErrorText, Field, selectClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/api";
import { bahtToSatang, formatDate, satangToBaht } from "@/lib/format";
import { evidenceError, type Order, PAYMENT_LABELS, stateLabel } from "@/lib/orders";

const baht = (m: number) => `${satangToBaht(m)} บาท`;

function useAction(csrfToken: string) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(
    method: "POST" | "PUT",
    path: string,
    body: unknown,
    done: string,
    errors: Record<number, string> = {},
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendJson(method, path, body, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(errors[res.status] ?? res.message);
      return false;
    }
    setNotice(done);
    router.refresh();
    return true;
  }
  return { run, error, notice, busy, setError, setNotice, setBusy, router };
}

export function OrderDetail({
  order: o,
  isOwner,
  csrfToken,
}: {
  order: Order;
  isOwner: boolean;
  csrfToken: string;
}) {
  const a = useAction(csrfToken);
  const holdExpiries = o.items
    .map((i) => i.reservation?.expiresAt)
    .filter((x): x is string => !!x)
    .sort();
  const pendingPayments = o.payments.filter(
    (p) => p.status !== "CONFIRMED" && p.status !== "REJECTED",
  );
  const canCancel = ["DRAFT", "WAITING_VARIANT", "RESERVED_WAITING_PAYMENT"].includes(o.state);
  const canEditAddress = [
    "RESERVED_WAITING_PAYMENT",
    "PAID_WAITING_ADDRESS",
    "READY_TO_SHIP",
  ].includes(o.state);

  // One idempotency key per distinct request: a retry/double-click of the same request reuses it (the API
  // replays instead of acting twice); a changed request gets a new key.
  const keys = useRef(new Map<string, string>());
  const keyFor = (request: string) => {
    let k = keys.current.get(request);
    if (!k) {
      k = crypto.randomUUID();
      keys.current.set(request, k);
    }
    return k;
  };

  async function confirmOrder() {
    if (!o.quote) return;
    const idempotencyKey = keyFor(`confirm:${o.id}:${o.version}:${o.quote.summaryHash}`);
    await a.run(
      "POST",
      `/orders/${o.id}/confirm`,
      { version: o.version, summaryHash: o.quote.summaryHash, idempotencyKey },
      "ยืนยันคำสั่งซื้อและจองสินค้าแล้ว",
      {
        409: "ข้อมูลคำสั่งซื้อเปลี่ยนไปหรือสินค้าไม่พอ กรุณาโหลดหน้าใหม่แล้วตรวจสอบยอดอีกครั้ง",
        422: "ร้านยังไม่ได้ตั้งค่าค่าจัดส่ง กรุณาตั้งค่าที่หน้า ตั้งค่าร้าน",
      },
    );
  }

  async function cancelOrder() {
    if (!window.confirm("ยกเลิกคำสั่งซื้อนี้ใช่หรือไม่ (สินค้าที่จองไว้จะถูกคืน)")) return;
    await a.run("POST", `/orders/${o.id}/cancel`, undefined, "ยกเลิกคำสั่งซื้อแล้ว");
  }

  async function saveAddress(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const recipientName = String(f.get("recipientName") ?? "").trim();
    const phone = String(f.get("phone") ?? "").trim();
    const address = String(f.get("address") ?? "").trim();
    if (!recipientName || !phone) return a.setError("กรุณากรอกชื่อผู้รับและเบอร์โทร");
    if (address.length < 10) return a.setError("ที่อยู่ต้องมีอย่างน้อย 10 ตัวอักษร");
    await a.run("PUT", `/orders/${o.id}/address`, { recipientName, phone, address }, "บันทึกที่อยู่แล้ว");
  }

  async function uploadEvidence(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get("file");
    if (!(file instanceof File) || file.size === 0) return a.setError("กรุณาเลือกไฟล์หลักฐาน");
    const bad = evidenceError(file);
    if (bad) return a.setError(bad);
    const body = new FormData();
    body.append("file", file);
    a.setBusy(true);
    a.setError(null);
    a.setNotice(null);
    try {
      const res = await fetch(`/api/orders/${o.id}/evidence`, {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
        body,
        credentials: "same-origin",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        a.setError(d && typeof d.message === "string" ? d.message : "อัปโหลดไม่สำเร็จ กรุณาลองใหม่");
      } else {
        a.setNotice("อัปโหลดหลักฐานแล้ว รอเจ้าของร้านตรวจสอบ");
        a.router.refresh();
      }
    } catch {
      a.setError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่");
    }
    a.setBusy(false);
  }

  async function verify(e: React.FormEvent<HTMLFormElement>, paymentId: string) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const decision = String(f.get("decision")) === "REJECT" ? "REJECT" : "CONFIRM";
    const amountMinor = bahtToSatang(String(f.get("amount") ?? ""));
    const reference = String(f.get("reference") ?? "").trim();
    const reason = String(f.get("reason") ?? "").trim();
    if (amountMinor === null && decision === "CONFIRM")
      return a.setError("ยอดเงินต้องเป็นจำนวนเงินบาท ทศนิยมไม่เกิน 2 ตำแหน่ง");
    if (decision === "CONFIRM" && !reference)
      return a.setError("กรุณากรอกเลขอ้างอิงจากรายการบัญชีธนาคาร");
    if (decision === "REJECT" && !reason) return a.setError("กรุณากรอกเหตุผลที่ปฏิเสธ");
    await a.run(
      "POST",
      `/payments/${paymentId}/verify`,
      {
        decision,
        amountMinor,
        reference: reference || null,
        reason: reason || null,
        idempotencyKey: keyFor(`verify:${paymentId}:${decision}:${amountMinor}:${reference}`),
      },
      decision === "CONFIRM" ? "บันทึกการยืนยันการชำระเงินแล้ว" : "บันทึกการปฏิเสธแล้ว",
      { 409: "ยอดเงินหรือเลขอ้างอิงไม่ถูกต้อง หรือเลขอ้างอิงซ้ำ/สถานะไม่เหมาะสม" },
    );
  }

  async function ship(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const carrier = String(f.get("carrier") ?? "").trim();
    const trackingCode = String(f.get("trackingCode") ?? "").trim();
    if (!carrier || !trackingCode) return a.setError("กรุณากรอกขนส่งและเลขพัสดุ");
    await a.run("POST", `/orders/${o.id}/ship`, { carrier, trackingCode }, "บันทึกการจัดส่งแล้ว");
  }

  return (
    <div className="flex flex-col gap-8">
      <div role="status" className="text-sm text-green-700 dark:text-green-400">
        {a.notice}
      </div>
      <ErrorText message={a.error} />

      <section aria-labelledby="sum-h" className="flex flex-col gap-1">
        <h2 id="sum-h" className="text-lg font-medium">
          สรุป
        </h2>
        <p>เลขที่: {o.number}</p>
        <p>
          สถานะ: <strong>{stateLabel(o.state)}</strong>
          {o.issue && (
            <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive">
              มีปัญหา
            </span>
          )}
        </p>
        <p>ลูกค้า: {o.customer.displayName}</p>
        <p>สร้างเมื่อ: {formatDate(o.createdAt)}</p>
        <p>
          ยอดรวม: {baht(o.totalMinor)} (ค่าจัดส่ง {baht(o.shippingMinor)})
        </p>
        {o.state === "RESERVED_WAITING_PAYMENT" && holdExpiries[0] && (
          <p>สินค้าจองไว้ถึง: {formatDate(holdExpiries[0])}</p>
        )}
      </section>

      <section aria-labelledby="items-h" className="flex flex-col gap-2">
        <h2 id="items-h" className="text-lg font-medium">
          รายการสินค้า
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">รายการสินค้าในคำสั่งซื้อ</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-2">
                  SKU
                </th>
                <th scope="col" className="p-2">
                  ชื่อ
                </th>
                <th scope="col" className="p-2">
                  ราคา/หน่วย (บาท)
                </th>
                <th scope="col" className="p-2">
                  จำนวน
                </th>
                <th scope="col" className="p-2">
                  การจอง
                </th>
              </tr>
            </thead>
            <tbody>
              {o.items.map((i) => (
                <tr key={i.id} className="border-b">
                  <td className="p-2">{i.sku}</td>
                  <td className="p-2">{i.name}</td>
                  <td className="p-2">{satangToBaht(i.unitPriceMinor)}</td>
                  <td className="p-2">
                    {i.qty} {i.salesUnit}
                  </td>
                  <td className="p-2">
                    {i.reservation
                      ? `${i.reservation.state}${i.reservation.expiresAt ? ` (ถึง ${formatDate(i.reservation.expiresAt)})` : ""}`
                      : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {o.quote && (
        <section aria-labelledby="quote-h" className="flex flex-col gap-2">
          <h2 id="quote-h" className="text-lg font-medium">
            สรุปราคา
          </h2>
          <p>ราคาสินค้ารวม: {baht(o.quote.subtotalMinor)}</p>
          <p>ค่าจัดส่ง: {baht(o.quote.shippingMinor)}</p>
          <p>
            ยอดรวมทั้งสิ้น: <strong>{satangToBaht(o.quote.totalMinor)}</strong> บาท
          </p>
          {!o.quote.shippingConfigured && (
            <p className="text-sm text-destructive">
              ร้านยังไม่ได้ตั้งค่าค่าจัดส่ง กรุณาตั้งค่าที่หน้า ตั้งค่าร้าน ก่อนยืนยัน
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {o.state === "DRAFT" && (
              <Button
                type="button"
                disabled={a.busy || !o.quote.shippingConfigured}
                onClick={confirmOrder}
              >
                ยืนยันคำสั่งซื้อ (จองสินค้า)
              </Button>
            )}
            {o.state === "DRAFT" && (
              <Button
                type="button"
                variant="outline"
                disabled={a.busy}
                onClick={() =>
                  a.run(
                    "POST",
                    `/orders/${o.id}/waiting-variant`,
                    undefined,
                    "เปลี่ยนเป็นรอข้อมูลตัวเลือกแล้ว",
                  )
                }
              >
                รอข้อมูลตัวเลือก
              </Button>
            )}
            {o.state === "WAITING_VARIANT" && (
              <Button
                type="button"
                variant="outline"
                disabled={a.busy}
                onClick={() =>
                  a.run("POST", `/orders/${o.id}/resume-draft`, undefined, "กลับเป็นร่างแล้ว")
                }
              >
                กลับเป็นร่าง
              </Button>
            )}
          </div>
        </section>
      )}

      {canEditAddress || o.address ? (
        <section aria-labelledby="addr-h" className="flex flex-col gap-3">
          <h2 id="addr-h" className="text-lg font-medium">
            ที่อยู่จัดส่ง
          </h2>
          {canEditAddress ? (
            <form method="post" onSubmit={saveAddress} className="grid gap-3 sm:grid-cols-2">
              <Field
                id="recipientName"
                label="ชื่อผู้รับ"
                defaultValue={o.address?.recipientName ?? ""}
                maxLength={200}
              />
              <Field
                id="phone"
                label="เบอร์โทรผู้รับ"
                defaultValue={o.address?.phone ?? ""}
                maxLength={30}
              />
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label htmlFor="address" className="text-sm font-medium">
                  ที่อยู่
                </label>
                <textarea
                  id="address"
                  name="address"
                  defaultValue={o.address?.address ?? ""}
                  maxLength={500}
                  className="min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </div>
              <Button type="submit" disabled={a.busy} className="w-fit">
                บันทึกที่อยู่
              </Button>
            </form>
          ) : (
            o.address && (
              <p>
                {o.address.recipientName} {o.address.phone} {o.address.address}
              </p>
            )
          )}
        </section>
      ) : null}

      <section aria-labelledby="pay-h" className="flex flex-col gap-3">
        <h2 id="pay-h" className="text-lg font-medium">
          การชำระเงิน
        </h2>
        {o.payments.length === 0 && (
          <p className="text-sm text-muted-foreground">ยังไม่มีรายการชำระเงิน</p>
        )}
        {o.payments.map((p) => (
          <div key={p.id} className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
            <p>
              สถานะ: {PAYMENT_LABELS[p.status] ?? p.status}
              {p.amountMinor !== null && ` · ยอด ${baht(p.amountMinor)}`}
              {p.reference && ` · อ้างอิง ${p.reference}`}
            </p>
            <p className="text-muted-foreground">ส่งหลักฐานเมื่อ {formatDate(p.createdAt)}</p>
            {p.reviewReason && <p>เหตุผล: {p.reviewReason}</p>}
            {isOwner && p.evidenceId && (
              <a
                href={`/api/evidence/${p.evidenceId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-fit text-primary underline-offset-4 hover:underline"
              >
                ดูหลักฐานการชำระเงิน
              </a>
            )}
          </div>
        ))}

        {o.state === "RESERVED_WAITING_PAYMENT" && (
          <form method="post" onSubmit={uploadEvidence} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="file" className="text-sm font-medium">
                ไฟล์หลักฐานการชำระเงิน (PNG, JPEG, WebP, PDF ไม่เกิน 5 MB)
              </label>
              <input
                id="file"
                name="file"
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                className="text-sm"
              />
            </div>
            <Button type="submit" disabled={a.busy}>
              อัปโหลดหลักฐาน
            </Button>
          </form>
        )}

        {isOwner &&
          o.state === "RESERVED_WAITING_PAYMENT" &&
          pendingPayments.map((p) => (
            <form
              key={p.id}
              method="post"
              onSubmit={(e) => verify(e, p.id)}
              className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
              aria-label="ตรวจสอบการชำระเงิน"
            >
              <p className="text-sm sm:col-span-2">
                ยืนยันการชำระเงินหลังจากตรวจสอบรายการเงินเข้าจริงในรายการเดินบัญชีธนาคารของร้านแล้วเท่านั้น
                ยอดเงินต้องตรงกับยอดรวม ({baht(o.totalMinor)}) ทุกสตางค์ รูปสลิปไม่ใช่หลักฐานยืนยันการรับเงิน
              </p>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`decision-${p.id}`} className="text-sm font-medium">
                  ผลการตรวจสอบ
                </label>
                <select
                  id={`decision-${p.id}`}
                  name="decision"
                  defaultValue="CONFIRM"
                  className={selectClass}
                >
                  <option value="CONFIRM">ยืนยันว่าได้รับเงินแล้ว</option>
                  <option value="REJECT">ปฏิเสธ</option>
                </select>
              </div>
              <Field id="amount" label="ยอดเงินที่เข้าบัญชี (บาท)" inputMode="decimal" />
              <Field id="reference" label="เลขอ้างอิงรายการธนาคาร" maxLength={100} />
              <Field id="reason" label="เหตุผล (กรณีปฏิเสธ)" maxLength={500} />
              <Button type="submit" disabled={a.busy} className="w-fit">
                บันทึกผลการตรวจสอบ
              </Button>
            </form>
          ))}
      </section>

      {o.state === "READY_TO_SHIP" && (
        <section aria-labelledby="ship-h" className="flex flex-col gap-3">
          <h2 id="ship-h" className="text-lg font-medium">
            จัดส่งสินค้า
          </h2>
          <form method="post" onSubmit={ship} className="grid gap-3 sm:grid-cols-2">
            <Field id="carrier" label="ขนส่ง" maxLength={100} />
            <Field id="trackingCode" label="เลขพัสดุ" maxLength={100} />
            <Button type="submit" disabled={a.busy} className="w-fit">
              บันทึกการจัดส่ง
            </Button>
          </form>
        </section>
      )}

      {o.shipping && (
        <section aria-labelledby="shipinfo-h" className="flex flex-col gap-1">
          <h2 id="shipinfo-h" className="text-lg font-medium">
            ข้อมูลการจัดส่ง
          </h2>
          <p>
            ขนส่ง: {o.shipping.carrier ?? "-"} · เลขพัสดุ: {o.shipping.trackingCode ?? "-"}
          </p>
          {o.shipping.shippedAt && <p>ส่งเมื่อ: {formatDate(o.shipping.shippedAt)}</p>}
          {o.shipping.completedAt && <p>สำเร็จเมื่อ: {formatDate(o.shipping.completedAt)}</p>}
          {o.state === "SHIPPED" && (
            <Button
              type="button"
              disabled={a.busy}
              className="w-fit"
              onClick={() =>
                a.run("POST", `/orders/${o.id}/complete`, undefined, "ปิดคำสั่งซื้อสำเร็จแล้ว")
              }
            >
              ปิดงานสำเร็จ
            </Button>
          )}
        </section>
      )}

      {o.cases.length > 0 && (
        <section aria-labelledby="case-h" className="flex flex-col gap-2">
          <h2 id="case-h" className="text-lg font-medium">
            เคสที่เกี่ยวข้อง
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {o.cases.map((c) => (
              <li key={c.id}>
                {c.category} · {c.status}
                {c.reason ? ` · ${c.reason}` : ""} · {formatDate(c.createdAt)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="tl-h" className="flex flex-col gap-2">
        <h2 id="tl-h" className="text-lg font-medium">
          ประวัติ
        </h2>
        <ol className="flex flex-col gap-1 text-sm">
          {o.events.map((ev, i) => (
            <li key={i}>
              {formatDate(ev.createdAt)} · {ev.type}
              {ev.newState ? ` → ${stateLabel(ev.newState)}` : ""}
            </li>
          ))}
        </ol>
      </section>

      {canCancel && (
        <div>
          <Button type="button" variant="destructive" disabled={a.busy} onClick={cancelOrder}>
            ยกเลิกคำสั่งซื้อ
          </Button>
        </div>
      )}
    </div>
  );
}
