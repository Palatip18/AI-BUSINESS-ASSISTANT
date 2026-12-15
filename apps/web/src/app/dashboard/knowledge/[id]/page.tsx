import { notFound } from "next/navigation";
import { Suspense } from "react";
import { KnowledgeDetailView } from "@/components/knowledge-detail";
import { ErrorBox, PageShell } from "@/components/page-shell";
import type { KnowledgeDetail } from "@/lib/knowledge";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

type SP = Promise<Record<string, string | string[] | undefined>>;

async function Content({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const session = await requireScope("store");
  const { id } = await params;
  const sp = await searchParams;
  const res = await apiGet<KnowledgeDetail>(`/store/knowledge/${encodeURIComponent(id)}`);
  if (!res.ok) {
    if (res.status === 404 || res.status === 400) notFound();
    return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  }
  const w = typeof sp.warnings === "string" ? sp.warnings.split(",").filter((x) => /^[A-Z_]+$/.test(x)) : [];
  return (
    <KnowledgeDetailView
      detail={res.data}
      isOwner={session.store?.role === "OWNER"}
      csrfToken={session.csrfToken}
      warnings={w}
      truncated={sp.truncated === "1"}
      uploaded={sp.uploaded === "1"}
    />
  );
}

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  return (
    <PageShell title="รายละเอียดความรู้" back={{ href: "/dashboard/knowledge", label: "ฐานความรู้" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
