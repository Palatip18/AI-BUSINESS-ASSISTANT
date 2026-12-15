import { Suspense } from "react";
import { LineManager, type LineStatus } from "@/components/line-manager";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  const status = await apiGet<LineStatus>("/store/line");
  if (!status.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <LineManager
      status={status.data}
      isOwner={session.store?.role === "OWNER"}
      csrfToken={session.csrfToken}
    />
  );
}

export default function Page() {
  return (
    <PageShell title="LINE OA" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
