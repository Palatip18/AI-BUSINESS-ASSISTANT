"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthCard, ErrorText, Field } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { safeNext } from "@/lib/format";

const ERRORS: Record<string, string> = {
  google_failed: "เข้าสู่ระบบด้วย Google ไม่สำเร็จ กรุณาลองใหม่",
  account_exists: "อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านก่อน",
  not_allowed: "บัญชีนี้ไม่ได้รับอนุญาตให้เข้าสู่ระบบ",
  store_suspended: "ร้านค้าของบัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ",
};

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const code = params.get("error");
  const next = safeNext(params.get("next"));
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState<string | null>(
    code ? (ERRORS[code] ?? "เกิดข้อผิดพลาด กรุณาลองใหม่") : null,
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/auth/providers")
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => setGoogle(p?.google === true))
      .catch(() => setGoogle(false));
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const res = await postJson("/auth/login", {
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!res.ok) {
      setError(res.message);
      setBusy(false);
      return;
    }
    router.replace(next);
    router.refresh();
  }

  return (
    <AuthCard title="เข้าสู่ระบบ">
      <form method="post" onSubmit={submit} className="flex flex-col gap-4">
        <Field id="email" label="อีเมล" type="email" autoComplete="email" required />
        <Field
          id="password"
          label="รหัสผ่าน"
          type="password"
          autoComplete="current-password"
          required
        />
        <ErrorText message={error} />
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}
        </Button>
      </form>
      {google && (
        <a
          href="/api/auth/google/start"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-border text-sm font-medium hover:bg-muted"
        >
          เข้าสู่ระบบด้วย Google
        </a>
      )}
      <p className="text-sm text-muted-foreground">
        ยังไม่มีบัญชี?{" "}
        <Link
          href={next === "/" ? "/register" : `/register?next=${encodeURIComponent(next)}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          สมัครสมาชิก
        </Link>
      </p>
    </AuthCard>
  );
}
