"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { textareaClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { iRequest } from "@/lib/inbox";

export function Tag({ children, testId }: { children: string; testId?: string }) {
  return (
    <span data-testid={testId} className="rounded-md border px-2 py-0.5 text-xs">
      {children}
    </span>
  );
}

/** Owner-only AI on/off switch. */
export function AiSwitch({ enabled, csrfToken }: { enabled: boolean; csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await iRequest<{ aiEnabled: boolean }>("PUT", "/store/ai", csrfToken, {
      enabled: !enabled,
    });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={busy} variant={enabled ? "outline" : "default"}>
          {enabled ? "ปิด AI" : "เปิด AI"}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  );
}

export function TakeoverToggle({
  conversationId, takeover, csrfToken,
}: { conversationId: string; takeover: boolean; csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await iRequest<{ takeover: boolean }>(
      "POST", `/store/conversations/${conversationId}/takeover`, csrfToken, { takeover: !takeover },
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={busy} variant="outline">
          {takeover ? "คืนให้ AI ตอบ" : "รับช่วงตอบเอง"}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  );
}

export function ReplyForm({ conversationId, csrfToken }: { conversationId: string; csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const text = String(new FormData(formEl).get("reply-text") ?? "").trim();
    if (!text) return setError("กรุณากรอกข้อความ");
    if (text.length > 2000) return setError("ข้อความต้องไม่เกิน 2,000 ตัวอักษร");
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await iRequest<{ messageId: string; deliveryStatus: string }>(
      "POST", `/store/conversations/${conversationId}/messages`, csrfToken, { text }, "message",
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    if (res.data.deliveryStatus === "FAILED") {
      setError("ส่งข้อความไม่สำเร็จ กรุณาลองใหม่");
    } else {
      formEl.reset();
      setNotice("ส่งข้อความแล้ว");
    }
    router.refresh();
  }

  return (
    <form method="post" onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="reply-text" className="text-sm font-medium">ข้อความตอบกลับลูกค้า</label>
        <textarea id="reply-text" name="reply-text" required maxLength={2000} rows={3} className={textareaClass} />
      </div>
      <div><Button type="submit" disabled={busy}>ส่งข้อความ</Button></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </form>
  );
}

export function ResolveForm({ caseId, csrfToken }: { caseId: string; csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = String(new FormData(e.currentTarget).get(`note-${caseId}`) ?? "").trim();
    if (!note) return setError("กรุณากรอกหมายเหตุการแก้ไข");
    if (note.length > 1000) return setError("หมายเหตุต้องไม่เกิน 1,000 ตัวอักษร");
    setBusy(true);
    setError(null);
    const res = await iRequest<{ status: string }>(
      "POST", `/store/support-cases/${caseId}/resolve`, csrfToken, { note },
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={submit} className="flex max-w-xl flex-col gap-2">
      <label htmlFor={`note-${caseId}`} className="text-sm font-medium">หมายเหตุการแก้ไข</label>
      <textarea id={`note-${caseId}`} name={`note-${caseId}`} required maxLength={1000} rows={2} className={textareaClass} />
      <div><Button type="submit" size="sm" disabled={busy}>ปิดเคส</Button></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  );
}
