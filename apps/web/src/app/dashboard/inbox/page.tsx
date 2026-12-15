import { Suspense } from "react";
import { AiSwitch, Tag } from "@/components/inbox-ui";
import { ErrorBox, Link, PageShell } from "@/components/page-shell";
import { formatDate } from "@/lib/format";
import { PAGE_SIZE, type ConversationList } from "@/lib/inbox";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const n = Number((await searchParams).page);
  const page = Number.isInteger(n) && n >= 1 && n <= 100000 ? n : 1;
  const session = await requireScope("store");
  const isOwner = session.store?.role === "OWNER";
  const res = await apiGet<ConversationList>(
    `/store/conversations?page=${page}&pageSize=${PAGE_SIZE}`,
  );
  if (!res.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  const { aiEnabled, total, items } = res.data;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="ai-h" className="flex flex-col gap-2 rounded-lg border p-4">
        <h2 id="ai-h" className="text-lg font-medium">AI ตอบลูกค้า</h2>
        <p data-testid="ai-status">{aiEnabled ? "AI เปิดอยู่" : "AI ปิดอยู่"}</p>
        {isOwner ? (
          <>
            <p className="text-sm text-muted-foreground">
              AI ปิดอยู่โดยค่าเริ่มต้น เมื่อเปิด AI จะตอบเฉพาะข้อความใหม่ที่ลูกค้าส่งหลังจากนั้น
              และจะไม่ตอบข้อความเก่าที่ส่งมาก่อนหน้า แม้จะปิดแล้วเปิดใหม่
            </p>
            <AiSwitch enabled={aiEnabled} csrfToken={session.csrfToken} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">เฉพาะเจ้าของร้านเท่านั้นที่เปิดหรือปิด AI ได้</p>
        )}
      </section>

      <section aria-labelledby="conv-h" className="flex flex-col gap-3">
        <h2 id="conv-h" className="text-lg font-medium">การสนทนา ({total})</h2>
        {items.length === 0 ? (
          <p data-testid="inbox-empty">ยังไม่มีการสนทนา</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((c) => (
              <li key={c.id} data-testid="conversation-item" className="rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/dashboard/inbox/${c.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                    {c.customer.displayName || "ลูกค้า LINE"}
                  </Link>
                  {c.takeover && <Tag testId="takeover-badge">พนักงานรับช่วง</Tag>}
                  {c.openCases > 0 && <Tag testId="open-cases-badge">{`เคสเปิด ${c.openCases}`}</Tag>}
                  <span className="text-muted-foreground">{formatDate(c.updatedAt)}</span>
                </div>
                {c.lastMessage && (
                  <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-muted-foreground">
                    {c.lastMessage.body}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && (
          <nav aria-label="หน้า" className="flex items-center gap-3 text-sm">
            {page > 1 && <Link href={`/dashboard/inbox?page=${page - 1}`} className="underline">ก่อนหน้า</Link>}
            <span>หน้า {page} / {pages}</span>
            {page < pages && <Link href={`/dashboard/inbox?page=${page + 1}`} className="underline">ถัดไป</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  return (
    <PageShell title="กล่องข้อความ LINE" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
