"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, ErrorText, Field } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

export function OnboardingForm({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const storeName = String(new FormData(e.currentTarget).get("storeName") ?? "").trim();
    if (storeName.length < 1 || storeName.length > 80) {
      setError("ชื่อร้านต้องยาว 1–80 ตัวอักษร");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await postJson("/onboarding", { storeName }, csrfToken);
    if (!res.ok) {
      setError(res.status === 403 ? "บัญชีนี้ไม่สามารถสร้างร้านได้" : res.message);
      setBusy(false);
      return;
    }
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <AuthCard title="สร้างร้านของคุณ">
      <form method="post" onSubmit={submit} className="flex flex-col gap-4">
        <Field id="storeName" label="ชื่อร้าน" maxLength={80} required />
        <ErrorText message={error} />
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "กำลังสร้างร้าน..." : "สร้างร้าน"}
        </Button>
      </form>
    </AuthCard>
  );
}
