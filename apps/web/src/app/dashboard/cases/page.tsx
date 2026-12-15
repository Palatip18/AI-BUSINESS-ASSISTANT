import { Suspense } from "react";
import { CaseCard } from "@/components/case-card";
import { ErrorBox, PageShell } from "@/components/page-shell";
import type { SupportCase } from "@/lib/inbox";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  type Page = { items: SupportCase[]; total: number };
  const [openRes, resolvedRes] = await Promise.all([
    apiGet<Page>("/store/support-cases?status=OPEN&pageSize=100"),
    apiGet<Page>("/store/support-cases?status=RESOLVED&pageSize=100"),
  ]);
  if (!openRes.ok || !resolvedRes.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  const open = { data: openRes.data.items, total: openRes.data.total };
  const resolved = { data: resolvedRes.data.items, total: resolvedRes.data.total };
  const render = (list: SupportCase[], empty: string, testId: string) =>
    list.length === 0 ? (
      <p data-testid={testId}>{empty}</p>
    ) : (
      <ul className="flex flex-col gap-2">
        {list.map((c) => (
          <CaseCard key={c.id} c={c} csrfToken={session.csrfToken}
            customerName={c.customer?.displayName} conversationId={c.conversationId} />
        ))}
      </ul>
    );
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="open-h" className="flex flex-col gap-3">
        <h2 id="open-h" className="text-lg font-medium">เคสที่เปิดอยู่ ({open.total})</h2>
        {render(open.data, "ไม่มีเคสที่เปิดอยู่", "cases-open-empty")}
      </section>
      <section aria-labelledby="res-h" className="flex flex-col gap-3">
        <h2 id="res-h" className="text-lg font-medium">เคสที่แก้ไขแล้ว ({resolved.total})</h2>
        {render(resolved.data, "ยังไม่มีเคสที่แก้ไขแล้ว", "cases-resolved-empty")}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <PageShell title="เคสลูกค้า" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
