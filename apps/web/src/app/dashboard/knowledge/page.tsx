import { Suspense } from "react";
import { KnowledgeManager } from "@/components/knowledge-manager";
import { ErrorBox, PageShell } from "@/components/page-shell";
import type { KnowledgeList } from "@/lib/knowledge";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  const data = await apiGet<KnowledgeList>("/store/knowledge");
  if (!data.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <KnowledgeManager
      data={data.data}
      isOwner={session.store?.role === "OWNER"}
      csrfToken={session.csrfToken}
    />
  );
}

export default function Page() {
  return (
    <PageShell title="ฐานความรู้" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
