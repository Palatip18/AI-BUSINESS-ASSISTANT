"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

export type LineStatus = {
  provider: "MOCK" | "LIVE";
  connected: boolean;
  status: "NOT_CONNECTED" | "PENDING" | "ACTIVE";
  pendingVerification: boolean;
  webhookUrl: string | null;
  botUserIdSuffix: string | null;
  verifiedAt: string | null;
  activatedAt: string | null;
};

const STATUS_TEXT: Record<LineStatus["status"], string> = {
  NOT_CONNECTED: "ยังไม่เชื่อมต่อ",
  PENDING: "รอยืนยัน Webhook",
  ACTIVE: "เชื่อมต่อแล้ว",
};

export function LineManager({
  status,
  isOwner,
  csrfToken,
}: {
  status: LineStatus;
  isOwner: boolean;
  csrfToken: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const shownUrl = webhookUrl ?? status.webhookUrl;
  const label =
    status.pendingVerification && status.status === "NOT_CONNECTED"
      ? STATUS_TEXT.PENDING
      : STATUS_TEXT[status.status];

  function failure(s: number, message: string) {
    if (s === 401) return "รหัสผ่านไม่ถูกต้อง";
    if (s === 422) return "LINE ไม่ยอมรับข้อมูลนี้ หรือระบบยังไม่ได้ตั้งค่าการเข้ารหัส กรุณาตรวจสอบแล้วลองใหม่";
    return message;
  }

  async function connect(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const fd = new FormData(formEl);
    const body = {
      channelSecret: String(fd.get("channel-secret") ?? ""),
      channelAccessToken: String(fd.get("channel-token") ?? ""),
      currentPassword: String(fd.get("connect-password") ?? ""),
    };
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await postJson<{ status: string; webhookUrl: string }>(
      "/store/line/credentials",
      body,
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) {
      setError(failure(res.status, res.message));
      return;
    }
    formEl.reset();
    setWebhookUrl(res.data.webhookUrl);
    setNotice("บันทึกแล้ว รอยืนยัน Webhook ใน LINE Developers Console");
    router.refresh();
  }

  async function disconnect(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const currentPassword = String(new FormData(formEl).get("disconnect-password") ?? "");
    if (
      !window.confirm(
        "ยกเลิกการเชื่อมต่อ LINE OA ใช่หรือไม่ ควรเพิกถอน Channel Access Token ใน LINE Developers Console ด้วย",
      )
    )
      return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await postJson("/store/line/disconnect", { currentPassword }, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(failure(res.status, res.message));
      return;
    }
    formEl.reset();
    setWebhookUrl(null);
    setNotice("ยกเลิกการเชื่อมต่อแล้ว");
    router.refresh();
  }

  async function copy() {
    if (!shownUrl) return;
    try {
      await navigator.clipboard.writeText(shownUrl);
      setCopied(true);
    } catch {
      setError("คัดลอกไม่สำเร็จ กรุณาคัดลอกด้วยตนเอง");
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      <section
        aria-labelledby="line-status-h"
        className="flex flex-col gap-2 rounded-lg border p-4"
      >
        <h2 id="line-status-h" className="text-lg font-medium">
          สถานะ
        </h2>
        {status.provider === "MOCK" && (
          <p className="rounded-md border border-destructive p-2 text-sm font-medium">
            โหมดทดสอบ (MOCK) — ยังไม่ได้เชื่อม LINE จริง
          </p>
        )}
        <p data-testid="line-status">{label}</p>
        {status.botUserIdSuffix && (
          <p className="text-sm text-muted-foreground">บอท: …{status.botUserIdSuffix}</p>
        )}
      </section>

      {shownUrl && (
        <section aria-labelledby="line-webhook-h" className="flex flex-col gap-2">
          <h2 id="line-webhook-h" className="text-lg font-medium">
            Webhook URL
          </h2>
          <code data-testid="webhook-url" className="break-all rounded-md bg-muted p-2 text-sm">
            {shownUrl}
          </code>
          <div>
            <Button type="button" variant="outline" onClick={copy}>
              {copied ? "คัดลอกแล้ว" : "คัดลอก Webhook URL"}
            </Button>
          </div>
          <ol className="list-decimal pl-6 text-sm">
            <li>วาง Webhook URL ใน LINE Developers Console</li>
            <li>เปิด Use webhook</li>
            <li>กด Verify</li>
            <li>ปิดข้อความตอบกลับอัตโนมัติของ LINE OA (กันตอบซ้อนกับ AI)</li>
          </ol>
          <div>
            <Button type="button" variant="outline" onClick={() => router.refresh()}>
              รีเฟรชสถานะ
            </Button>
          </div>
        </section>
      )}

      {isOwner && (
        <>
          <section aria-labelledby="line-connect-h" className="flex flex-col gap-3">
            <h2 id="line-connect-h" className="text-lg font-medium">
              ข้อมูลเชื่อมต่อ
            </h2>
            <p className="text-sm text-muted-foreground">
              ค่าเดิมจะไม่แสดงอีก กรอกค่าใหม่และยืนยันรหัสผ่านก่อนบันทึก
            </p>
            <form method="post" onSubmit={connect} className="flex max-w-md flex-col gap-3">
              <Field
                id="channel-secret"
                label="Channel Secret"
                type="password"
                autoComplete="off"
                required
              />
              <Field
                id="channel-token"
                label="Channel Access Token"
                type="password"
                autoComplete="off"
                required
              />
              <Field
                id="connect-password"
                label="รหัสผ่านปัจจุบัน"
                type="password"
                autoComplete="current-password"
                required
              />
              <div>
                <Button type="submit" disabled={busy}>
                  เชื่อมต่อ/เปลี่ยนข้อมูลเชื่อมต่อ
                </Button>
              </div>
            </form>
          </section>

          {status.status !== "NOT_CONNECTED" && (
            <section aria-labelledby="line-disc-h" className="flex flex-col gap-3">
              <h2 id="line-disc-h" className="text-lg font-medium">
                ยกเลิกการเชื่อมต่อ
              </h2>
              <p className="text-sm text-muted-foreground">
                หลังยกเลิก ควรเพิกถอน Channel Access Token ใน LINE Developers Console ด้วย
              </p>
              <form method="post" onSubmit={disconnect} className="flex max-w-md flex-col gap-3">
                <Field
                  id="disconnect-password"
                  label="รหัสผ่านปัจจุบัน (ยกเลิกการเชื่อมต่อ)"
                  type="password"
                  autoComplete="current-password"
                  required
                />
                <div>
                  <Button type="submit" variant="destructive" disabled={busy}>
                    ยกเลิกการเชื่อมต่อ
                  </Button>
                </div>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
}
