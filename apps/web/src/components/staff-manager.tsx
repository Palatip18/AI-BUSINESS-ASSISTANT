"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { formatDate } from "@/lib/format";

export type Member = {
  id: string;
  email: string;
  role: string;
  joinedAt: string;
  revokedAt: string | null;
};
export type Invitation = { id: string; email: string; expiresAt: string };

const ROLES: Record<string, string> = {
  OWNER: "เจ้าของร้าน",
  STAFF: "พนักงานร้าน",
  PLATFORM_OWNER: "เจ้าของแพลตฟอร์ม",
  PLATFORM_STAFF: "พนักงานแพลตฟอร์ม",
};

/** Shared by store (/store) and platform (/platform) staff management. */
export function StaffManager({
  apiBase,
  membersPath,
  invitePage,
  members,
  invitations,
  csrfToken,
}: {
  apiBase: "/store" | "/platform";
  membersPath: "members" | "staff";
  invitePage: "/invite" | "/platform-invite";
  members: Member[];
  invitations: Invitation[];
  csrfToken: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function act(path: string, body?: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    const res = await postJson(path, body, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 409 ? "อีเมลนี้มีคำเชิญหรือเป็นสมาชิกอยู่แล้ว" : res.message);
      return false;
    }
    router.refresh();
    return true;
  }

  async function revokeMember(m: Member) {
    if (!window.confirm(`ถอดสิทธิ์ ${m.email} ใช่หรือไม่`)) return;
    await act(`${apiBase}/${membersPath}/${m.id}/revoke`);
  }

  async function revokeInvitation(i: Invitation) {
    if (!window.confirm(`ยกเลิกคำเชิญของ ${i.email} ใช่หรือไม่`)) return;
    await act(`${apiBase}/invitations/${i.id}/revoke`);
  }

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const email = String(new FormData(formEl).get("invite-email") ?? "");
    setLink(null);
    setCopied(false);
    setBusy(true);
    setError(null);
    const res = await postJson<{ token: string }>(`${apiBase}/invitations`, { email }, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 409 ? "อีเมลนี้มีคำเชิญหรือเป็นสมาชิกอยู่แล้ว" : res.message);
      return;
    }
    setLink(`${window.location.origin}${invitePage}?token=${encodeURIComponent(res.data.token)}`);
    formEl.reset();
    router.refresh();
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError("คัดลอกไม่สำเร็จ กรุณาคัดลอกลิงก์ด้วยตนเอง");
    }
  }

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <section aria-labelledby="members-h" className="flex flex-col gap-2">
        <h2 id="members-h" className="text-lg font-medium">
          สมาชิก
        </h2>
        {members.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีสมาชิก</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">รายชื่อสมาชิก</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className="p-2">
                    อีเมล
                  </th>
                  <th scope="col" className="p-2">
                    บทบาท
                  </th>
                  <th scope="col" className="p-2">
                    เข้าร่วมเมื่อ
                  </th>
                  <th scope="col" className="p-2">
                    สถานะ
                  </th>
                  <th scope="col" className="p-2">
                    <span className="sr-only">จัดการ</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id} className="border-b">
                    <td className="p-2">{m.email}</td>
                    <td className="p-2">{ROLES[m.role] ?? m.role}</td>
                    <td className="p-2 whitespace-nowrap">{formatDate(m.joinedAt)}</td>
                    <td className="p-2">{m.revokedAt ? "ถูกถอดสิทธิ์" : "ใช้งานอยู่"}</td>
                    <td className="p-2">
                      {!m.revokedAt && !m.role.endsWith("OWNER") && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          aria-label={`ถอดสิทธิ์ ${m.email}`}
                          onClick={() => revokeMember(m)}
                        >
                          ถอดสิทธิ์
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="inv-h" className="flex flex-col gap-2">
        <h2 id="inv-h" className="text-lg font-medium">
          คำเชิญที่รอดำเนินการ
        </h2>
        {invitations.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีคำเชิญที่รอดำเนินการ</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {invitations.map((i) => (
              <li
                key={i.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
              >
                <span>
                  {i.email}{" "}
                  <span className="text-muted-foreground">(หมดอายุ {formatDate(i.expiresAt)})</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-label={`ยกเลิกคำเชิญ ${i.email}`}
                  onClick={() => revokeInvitation(i)}
                >
                  ยกเลิกคำเชิญ
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="new-h" className="flex flex-col gap-3">
        <h2 id="new-h" className="text-lg font-medium">
          เชิญสมาชิกใหม่
        </h2>
        <form method="post" onSubmit={invite} className="flex flex-col gap-3 sm:max-w-md">
          <Field id="invite-email" label="อีเมลผู้ได้รับเชิญ" type="email" required />
          <Button type="submit" disabled={busy}>
            สร้างลิงก์คำเชิญ
          </Button>
        </form>
        {link && (
          <div className="flex flex-col gap-2 rounded-lg border p-3" role="status">
            <p className="text-sm font-medium">ลิงก์คำเชิญ (แสดงครั้งเดียว กรุณาคัดลอกตอนนี้)</p>
            <code data-testid="invite-link" className="break-all text-sm">
              {link}
            </code>
            <div className="flex items-center gap-3">
              <Button type="button" variant="outline" size="sm" onClick={copy}>
                {copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              ลิงก์หมดอายุใน 72 ชั่วโมง และใช้ได้ครั้งเดียวสำหรับอีเมลที่เชิญเท่านั้น
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
