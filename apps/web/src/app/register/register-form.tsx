"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { AuthCard, ErrorText, Field } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { safeNext } from "@/lib/format";

export function RegisterForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"), "/onboarding");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password.length < 12 || password.length > 128) {
      setError("รหัสผ่านต้องยาว 12–128 ตัวอักษร");
      return;
    }
    if (password !== form.get("confirm")) {
      setError("รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await postJson("/auth/register", { email: form.get("email"), password });
    if (!res.ok) {
      setError(res.status === 409 ? "อีเมลนี้ถูกใช้งานแล้ว" : res.message);
      setBusy(false);
      return;
    }
    router.replace(next);
    router.refresh();
  }

  return (
    <AuthCard title="สมัครสมาชิก">
      <form method="post" onSubmit={submit} className="flex flex-col gap-4">
        <Field id="email" label="อีเมล" type="email" autoComplete="email" required />
        <Field
          id="password"
          label="รหัสผ่าน (12–128 ตัวอักษร)"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
        />
        <Field
          id="confirm"
          label="ยืนยันรหัสผ่าน"
          type="password"
          autoComplete="new-password"
          required
        />
        <ErrorText message={error} />
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "กำลังสมัคร..." : "สมัครสมาชิก"}
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        มีบัญชีอยู่แล้ว?{" "}
        <Link
          href={next === "/onboarding" ? "/login" : `/login?next=${encodeURIComponent(next)}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          เข้าสู่ระบบ
        </Link>
      </p>
    </AuthCard>
  );
}
