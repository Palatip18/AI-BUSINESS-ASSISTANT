import { Suspense } from "react";
import { ErrorBox, Link, PageShell } from "@/components/page-shell";
import { GenerateButton, type MemberOption, ScheduleManager } from "@/components/report-actions";
import {
  NARRATIVE_LABELS,
  REPORT_STATUS_LABELS,
  type ReportListItem,
  type ReportSchedule,
} from "@/lib/dashboard";
import { formatDate } from "@/lib/format";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  const isOwner = session.store?.role === "OWNER";
  const [list, schedule, members] = await Promise.all([
    apiGet<ReportListItem[]>("/store/reports"),
    isOwner ? apiGet<ReportSchedule>("/store/reports/schedule") : Promise.resolve(null),
    isOwner ? apiGet<MemberOption[]>("/store/members") : Promise.resolve(null),
  ]);
  if (!list.ok) return <ErrorBox message="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <div className="flex flex-col gap-8">
      <GenerateButton csrfToken={session.csrfToken} />
      <section aria-labelledby="rl-h" className="flex flex-col gap-3">
        <h2 id="rl-h" className="text-lg font-medium">
          รายงานที่ผ่านมา
        </h2>
        {list.data.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีรายงาน</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">รายการรายงาน</caption>
              <thead>
                <tr className="border-b">
                  {["วันที่ธุรกิจ", "ช่วงเวลา", "ตัดรอบ", "สถานะ", "ข้อความสรุป", ""].map((h, i) => (
                    <th key={i} scope="col" className="p-2 font-medium">
                      {h || <span className="sr-only">เปิด</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.id} className="border-b">
                    <td className="p-2">{r.businessDate.slice(0, 10)}</td>
                    <td className="p-2">{r.slotKey}</td>
                    <td className="p-2 whitespace-nowrap">{formatDate(r.cutoffAt)}</td>
                    <td className="p-2">{REPORT_STATUS_LABELS[r.status] ?? r.status}</td>
                    <td className="p-2">
                      {NARRATIVE_LABELS[r.narrativeStatus] ?? r.narrativeStatus}
                    </td>
                    <td className="p-2">
                      <Link
                        href={`/dashboard/reports/${r.id}`}
                        className="text-primary hover:underline"
                      >
                        เปิดรายงาน
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {isOwner &&
        (schedule?.ok && members?.ok ? (
          <ScheduleManager
            data={schedule.data}
            members={members.data}
            csrfToken={session.csrfToken}
          />
        ) : (
          <ErrorBox message="โหลดตารางส่งรายงานไม่สำเร็จ กรุณาลองใหม่" />
        ))}
    </div>
  );
}

export default function Page() {
  return (
    <PageShell title="รายงานประจำวัน" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
