"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field, selectClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/api";
import type { ReportSchedule } from "@/lib/dashboard";
import { formatDate } from "@/lib/format";

export function GenerateButton({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await sendJson<{ id: string }>(
      "POST",
      "/store/reports/generate",
      undefined,
      csrfToken,
    );
    if (res.ok) {
      router.push(`/dashboard/reports/${res.data.id}`);
      return;
    }
    setBusy(false);
    setError(
      res.status === 503 ? "สร้างรายงานไม่สำเร็จ (REPORT_FAILED) กรุณาลองใหม่อีกครั้ง" : res.message,
    );
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? "กำลังสร้าง..." : "สร้างรายงานล่าสุด"}
        </Button>
      </div>
      <ErrorText message={error} />
    </form>
  );
}

export type MemberOption = { id: string; email: string; role: string; revokedAt: string | null };

const HEX = /^U[0-9a-f]{32}$/;

export function ScheduleManager({
  data,
  members,
  csrfToken,
}: {
  data: ReportSchedule;
  members: MemberOption[];
  csrfToken: string;
}) {
  const router = useRouter();
  const s = data.schedule;
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const max = Number(f.get("maxSendsPerRun"));
    const localTime = String(f.get("localTime") ?? "");
    const timezone = String(f.get("timezone") ?? "").trim();
    setSaved(false);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime) || !timezone) {
      setError("กรุณากรอกเวลา (HH:MM) และเขตเวลาให้ถูกต้อง");
      return;
    }
    if (!Number.isInteger(max) || max < 1 || max > 20) {
      setError("จำนวนส่งสูงสุดต่อรอบต้องเป็นจำนวนเต็ม 1-20");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await sendJson(
      "PUT",
      "/store/reports/schedule",
      {
        enabled: f.get("enabled") === "on",
        deliveryEnabled: f.get("deliveryEnabled") === "on",
        localTime,
        timezone,
        maxSendsPerRun: max,
      },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 400 ? "ข้อมูลตารางเวลาไม่ถูกต้อง (ตรวจสอบเขตเวลา)" : res.message);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  async function addRecipient(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const f = new FormData(formEl);
    const lineUserId = String(f.get("lineUserId") ?? "").trim();
    const memberId = String(f.get("memberId") ?? "");
    if (!memberId) return setError("กรุณาเลือกสมาชิก");
    if (!HEX.test(lineUserId)) return setError("LINE User ID ต้องขึ้นต้นด้วย U ตามด้วยเลขฐานสิบหก 32 ตัว");
    setBusy(true);
    setError(null);
    const label = String(f.get("displayLabel") ?? "").trim();
    const res = await sendJson(
      "POST",
      "/store/reports/recipients",
      {
        memberId,
        lineUserId,
        displayLabel: label || null,
      },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) {
      setError(
        res.status === 409 ? "เพิ่มผู้รับไม่ได้ เพราะยังไม่ได้เชื่อมต่อ LINE หรือยังไม่ได้ตั้งตารางเวลา" : res.message,
      );
      return;
    }
    formEl.reset();
    router.refresh();
  }

  const [linkHint, setLinkHint] = useState<string | null>(null);
  async function requestCode(id: string) {
    setBusy(true);
    setError(null);
    const res = await sendJson("POST", `/store/reports/recipients/${id}/link-code`, {}, csrfToken);
    setBusy(false);
    if (!res.ok) {
      return setError(
        res.status === 404 ? "ขอรหัสได้เฉพาะสมาชิกที่เป็นเจ้าของรายการนี้เท่านั้น" : res.message,
      );
    }
    const d = res.data as { code: string };
    setLinkHint(`ส่งข้อความ LINK ${d.code} ไปที่ LINE OA ของร้านภายใน 15 นาที (ใช้ได้ครั้งเดียว)`);
  }

  async function remove(id: string, name: string) {
    if (!window.confirm(`ลบผู้รับ ${name} ใช่หรือไม่`)) return;
    setBusy(true);
    setError(null);
    const res = await sendJson("DELETE", `/store/reports/recipients/${id}`, undefined, csrfToken);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="sched-h" className="flex flex-col gap-3">
        <h2 id="sched-h" className="text-lg font-medium">
          ตารางส่งรายงาน (เจ้าของร้านเท่านั้น)
        </h2>
        <form method="post" onSubmit={save} className="flex flex-col gap-3 sm:max-w-md">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="enabled" defaultChecked={s?.enabled ?? false} />
            เปิดสร้างรายงานอัตโนมัติ
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="deliveryEnabled"
              defaultChecked={s?.deliveryEnabled ?? false}
            />
            เปิดส่งรายงานทาง LINE
          </label>
          <Field
            id="localTime"
            label="เวลาส่ง (HH:MM)"
            type="time"
            required
            defaultValue={s?.localTime ?? "18:00"}
          />
          <Field
            id="timezone"
            label="เขตเวลา"
            required
            defaultValue={s?.timezone ?? "Asia/Bangkok"}
          />
          <Field
            id="maxSendsPerRun"
            label="จำนวนส่งสูงสุดต่อรอบ (1-20)"
            type="number"
            min={1}
            max={20}
            required
            defaultValue={s?.maxSendsPerRun ?? 5}
          />
          <div>
            <Button type="submit" disabled={busy}>
              บันทึกตารางเวลา
            </Button>
          </div>
          {saved && (
            <p role="status" className="text-sm">
              บันทึกตารางเวลาแล้ว
            </p>
          )}
        </form>
      </section>

      <section aria-labelledby="rcpt-h" className="flex flex-col gap-3">
        <h2 id="rcpt-h" className="text-lg font-medium">
          ผู้รับรายงาน
        </h2>
        <p className="text-sm text-muted-foreground">
          ระบบจะส่งรายงานเฉพาะผู้รับที่ยืนยันตัวตนแล้วเท่านั้น ขณะนี้การยืนยันตัวตนผ่านการเชื่อมบัญชี LINE
          ยังไม่พร้อมใช้งานในสภาพแวดล้อมนี้ ผู้รับที่เพิ่มจึงจะอยู่ในสถานะ &quot;รอยืนยันตัวตน LINE&quot;
          และยังไม่ได้รับรายงาน
        </p>
        {data.recipients.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีผู้รับรายงาน</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {linkHint ? (
              <li role="status" className="rounded-lg border p-3 text-sm font-medium">
                {linkHint}
              </li>
            ) : null}
            {data.recipients.map((r) => {
              const name = r.displayLabel || r.lineUserId;
              return (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
                >
                  <span>
                    {name}{" "}
                    <span className="font-mono text-xs text-muted-foreground">
                      ({r.lineUserId})
                    </span>{" "}
                    {r.status === "PENDING" ? (
                      <strong>รอยืนยันตัวตน LINE</strong>
                    ) : (
                      <span>
                        {r.status}
                        {r.verifiedAt ? ` เมื่อ ${formatDate(r.verifiedAt)}` : ""}
                      </span>
                    )}
                  </span>
                  {r.status === "PENDING" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`ขอรหัสเชื่อม LINE ของ ${name}`}
                      onClick={() => requestCode(r.id)}
                    >
                      ขอรหัสเชื่อม LINE
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-label={`ลบผู้รับ ${name}`}
                    onClick={() => remove(r.id, name)}
                  >
                    ลบ
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <form method="post" onSubmit={addRecipient} className="flex flex-col gap-3 sm:max-w-md">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="memberId" className="text-sm font-medium">
              สมาชิก
            </label>
            <select id="memberId" name="memberId" className={selectClass} required defaultValue="">
              <option value="" disabled>
                เลือกสมาชิก
              </option>
              {members
                .filter((m) => !m.revokedAt)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.email}
                  </option>
                ))}
            </select>
          </div>
          <Field
            id="lineUserId"
            label="LINE User ID (U + เลขฐานสิบหก 32 ตัว)"
            required
            autoComplete="off"
          />
          <Field id="displayLabel" label="ชื่อที่แสดง (ไม่บังคับ)" maxLength={100} />
          <div>
            <Button type="submit" disabled={busy}>
              เพิ่มผู้รับ
            </Button>
          </div>
        </form>
      </section>
      <ErrorText message={error} />
    </div>
  );
}
