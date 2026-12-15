import { Tag, ResolveForm } from "@/components/inbox-ui";
import { Link } from "@/components/page-shell";
import { formatDate } from "@/lib/format";
import { CASE_STATUS_LABELS, CATEGORY_LABELS, lbl, type CaseView } from "@/lib/inbox";

/** All text rendered as plain React text nodes (escaped), never HTML. */
export function CaseCard({
  c, csrfToken, customerName, conversationId,
}: {
  c: CaseView;
  csrfToken: string;
  customerName?: string | null;
  conversationId?: string | null;
}) {
  return (
    <li data-testid="case-item" className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Tag>{lbl(CATEGORY_LABELS, c.category)}</Tag>
        <Tag>{lbl(CASE_STATUS_LABELS, c.status)}</Tag>
        {customerName && <span className="font-medium">{customerName}</span>}
        <span className="text-muted-foreground">{formatDate(c.createdAt)}</span>
      </div>
      <p className="whitespace-pre-wrap break-words">เหตุผล: {c.reason}</p>
      <div>
        <p className="font-medium">ลูกค้าแจ้ง (ยังไม่ยืนยัน)</p>
        <p className="whitespace-pre-wrap break-words">{c.customerReported || "-"}</p>
      </div>
      <div>
        <p className="font-medium">ข้อเท็จจริงที่ตรวจสอบแล้ว</p>
        <p className="whitespace-pre-wrap break-words">{c.verifiedSummary || "-"}</p>
      </div>
      {conversationId && (
        <Link href={`/dashboard/inbox/${conversationId}`} className="text-primary underline-offset-4 hover:underline">
          ดูการสนทนา
        </Link>
      )}
      {c.status === "OPEN" && <ResolveForm caseId={c.id} csrfToken={csrfToken} />}
    </li>
  );
}
