import { Suspense } from "react";
import { LogoutButton } from "@/components/logout-button";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("blocked");
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">ร้านค้าถูกระงับการใช้งาน</h1>
      <p className="text-muted-foreground">ร้านค้าของบัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ</p>
      <p className="text-sm text-muted-foreground">{session.user.email}</p>
      <LogoutButton csrfToken={session.csrfToken} />
    </main>
  );
}

export default function BlockedPage() {
  return (
    <Suspense fallback={<p className="p-6">กำลังโหลด...</p>}>
      <Content />
    </Suspense>
  );
}
