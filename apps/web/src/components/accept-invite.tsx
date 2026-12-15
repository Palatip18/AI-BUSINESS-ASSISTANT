"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

const ERRORS: Record<number, string> = {
  403: "บัญชีนี้ไม่สามารถรับคำเชิญนี้ได้ (อีเมลไม่ตรงกับคำเชิญ หรือบัญชีอยู่ในร้านอื่นแล้ว)",
  404: "ไม่พบคำเชิญนี้",
  410: "คำเชิญหมดอายุหรือถูกใช้ไปแล้ว",
};

export function AcceptInvite({
  kind,
  token,
  csrfToken,
  signedInAs,
}: {
  kind: "store" | "platform";
  token: string;
  csrfToken: string | null;
  signedInAs: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const here = `${kind === "store" ? "/invite" : "/platform-invite"}?token=${encodeURIComponent(token)}`;
  const next = encodeURIComponent(here);

  async function accept() {
    setBusy(true);
    setError(null);
    const path = kind === "store" ? "/invitations/accept" : "/platform-invitations/accept";
    const res = await postJson(path, { token }, csrfToken ?? undefined);
    if (!res.ok) {
      setError(ERRORS[res.status] ?? res.message);
      setBusy(false);
      return;
    }
    router.replace(kind === "store" ? "/dashboard" : "/platform");
    router.refresh();
  }

  if (!signedInAs) {
    return (
      <div className="flex flex-col gap-3">
        <p>กรุณาเข้าสู่ระบบหรือสมัครสมาชิกด้วยอีเมลที่ได้รับคำเชิญ แล้วกลับมายอมรับคำเชิญ</p>
        <div className="flex gap-3">
          <Link
            href={`/login?next=${next}`}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            เข้าสู่ระบบ
          </Link>
          <Link
            href={`/register?next=${next}`}
            className="inline-flex h-9 items-center rounded-lg border px-4 text-sm font-medium hover:bg-muted"
          >
            สมัครสมาชิก
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">เข้าสู่ระบบเป็น {signedInAs}</p>
      <ErrorText message={error} />
      <Button type="button" size="lg" onClick={accept} disabled={busy}>
        {busy ? "กำลังดำเนินการ..." : "ยอมรับคำเชิญ"}
      </Button>
    </div>
  );
}
