"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

export function LogoutButton({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logout() {
    setBusy(true);
    setError(null);
    const res = await postJson("/auth/logout", undefined, csrfToken);
    if (!res.ok) {
      setError(res.message);
      setBusy(false);
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <Button type="button" variant="outline" onClick={logout} disabled={busy}>
        {busy ? "กำลังออกจากระบบ..." : "ออกจากระบบ"}
      </Button>
      <p className="text-xs text-muted-foreground">การออกจากระบบจะออกจากระบบทุกอุปกรณ์ของบัญชีนี้</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
