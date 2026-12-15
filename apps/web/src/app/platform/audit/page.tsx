import { Suspense } from "react";
import { AuditTable, type AuditRow } from "@/components/audit-table";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";
import { redirect } from "next/navigation";

async function Content() {
  const session = await requireScope("platform");
  if (session.platformRole !== "PLATFORM_OWNER") redirect("/platform");
  const res = await apiGet<AuditRow[]>("/platform/audit?limit=50");
  if (!res.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return <AuditTable rows={res.data} />;
}

export default function Page() {
  return (
    <PageShell title="ประวัติความปลอดภัยแพลตฟอร์ม" back={{ href: "/platform", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
