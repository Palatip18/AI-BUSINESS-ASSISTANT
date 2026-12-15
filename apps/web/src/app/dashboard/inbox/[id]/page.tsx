import { Suspense } from "react";
import { CaseCard } from "@/components/case-card";
import { ReplyForm, Tag, TakeoverToggle } from "@/components/inbox-ui";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { formatDate } from "@/lib/format";
import {
  creditText, DELIVERY_LABELS, isMockModel, lbl, OUTCOME_LABELS, RUN_STATUS_LABELS, SENDER_LABELS,
  type ConversationDetail,
} from "@/lib/inbox";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireScope("store");
  if (!/^[0-9a-fA-F-]{8,64}$/.test(id)) return <ErrorBox message="ไม่พบรายการ" />;
  const res = await apiGet<ConversationDetail>(`/store/conversations/${id}`);
  if (!res.ok) {
    return <ErrorBox message={res.status === 404 ? "ไม่พบการสนทนา" : "โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่"} />;
  }
  const { conversation, messages, cases, runs } = res.data;
  const openCases = cases.filter((c) => c.status === "OPEN");
  const csrf = session.csrfToken;
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-medium">{conversation.customer.displayName || "ลูกค้า LINE"}</h2>
        <Tag testId="takeover-state">{conversation.takeover ? "พนักงานรับช่วงอยู่ (AI ไม่ตอบ)" : "AI ตอบตามปกติ"}</Tag>
      </section>

      <section aria-labelledby="thread-h" className="flex flex-col gap-3">
        <h2 id="thread-h" className="text-lg font-medium">ข้อความ</h2>
        {messages.length === 0 ? (
          <p>ยังไม่มีข้อความ</p>
        ) : (
          <ul data-testid="message-thread" className="flex flex-col gap-2">
            {messages.map((m) => (
              <li key={m.id} data-testid="message-item"
                className={`rounded-lg border p-3 text-sm ${m.direction === "OUTBOUND" ? "ml-8 bg-muted" : "mr-8"}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <strong data-testid="sender-label" className="text-foreground">{lbl(SENDER_LABELS, m.senderType)}</strong>
                  <span>{formatDate(m.createdAt)}</span>
                  {m.direction === "OUTBOUND" && (
                    <span data-testid="delivery-status">{lbl(DELIVERY_LABELS, m.deliveryStatus)}</span>
                  )}
                </div>
                <p data-testid="message-body" className="mt-1 whitespace-pre-wrap break-words">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="act-h" className="flex flex-col gap-4">
        <h2 id="act-h" className="text-lg font-medium">การตอบกลับ</h2>
        <TakeoverToggle conversationId={conversation.id} takeover={conversation.takeover} csrfToken={csrf} />
        <ReplyForm conversationId={conversation.id} csrfToken={csrf} />
      </section>

      <section aria-labelledby="cases-h" className="flex flex-col gap-3">
        <h2 id="cases-h" className="text-lg font-medium">เคสที่เปิดอยู่ ({openCases.length})</h2>
        {openCases.length === 0 ? (
          <p data-testid="no-open-cases">ไม่มีเคสที่เปิดอยู่</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {openCases.map((c) => <CaseCard key={c.id} c={c} csrfToken={csrf} />)}
          </ul>
        )}
      </section>

      <section aria-labelledby="runs-h" className="flex flex-col gap-3">
        <h2 id="runs-h" className="text-lg font-medium">ประวัติการทำงานของ AI</h2>
        {runs.length === 0 ? (
          <p data-testid="no-runs">ยังไม่มีประวัติการทำงานของ AI</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {runs.map((r) => {
              const charge = r.usage.reduce((s, u) => s + Number(u.chargeMinor ?? 0), 0);
              return (
                <li key={r.id} data-testid="run-item" className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{formatDate(r.startedAt)}</span>
                    <Tag>{lbl(RUN_STATUS_LABELS, r.status)}</Tag>
                    <span data-testid="run-model">โมเดล: {r.model ?? "-"}</span>
                    {isMockModel(r.model) && <Tag testId="mock-badge">MOCK</Tag>}
                  </div>
                  <p>ผลลัพธ์: {lbl(OUTCOME_LABELS, r.outcome)}{r.errorCode ? ` (${r.errorCode})` : ""}</p>
                  <div>
                    <p className="font-medium">แหล่งความรู้ที่ใช้</p>
                    {r.aiRunSourceAsRuns.length === 0 ? <p className="text-muted-foreground">ไม่มี</p> : (
                      <ul className="list-disc pl-5">
                        {r.aiRunSourceAsRuns.map((s) => (
                          <li key={`${s.rank}-${s.chunk?.id}`}>
                            {s.chunk?.item?.title ?? "-"} (เวอร์ชัน {s.knowledgeVersion ?? "-"}, ความคล้าย {Number(s.similarity).toFixed(3)})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <p>
                    เครื่องมือที่ใช้:{" "}
                    {r.aiToolTraceAsRuns.length === 0
                      ? "ไม่มี"
                      : r.aiToolTraceAsRuns.map((t) => `${t.toolName} (${t.outcome})`).join(", ")}
                  </p>
                  <p data-testid="run-charge">ค่าบริการ: {creditText(charge)} เครดิต</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageShell title="การสนทนา" back={{ href: "/dashboard/inbox", label: "กล่องข้อความ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content params={params} />
      </Suspense>
    </PageShell>
  );
}
