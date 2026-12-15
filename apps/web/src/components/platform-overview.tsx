import { ErrorBox } from "@/components/page-shell";
import { DateRangeForm, PerformanceView, Section, Stat } from "@/components/metrics-ui";
import {
  costText,
  dashboardError,
  HEALTH_LABELS,
  type PlatformDashboard,
  rateText,
  VALUE_STATUS_LABELS,
  windowFromParams,
} from "@/lib/dashboard";
import { formatDate } from "@/lib/format";
import { apiGet } from "@/lib/server-api";

const th = "p-2 font-medium";
const n = (v: number) => v.toLocaleString("th-TH");

export async function PlatformOverview({ sp }: { sp: { from?: string; to?: string } }) {
  const w = windowFromParams(sp);
  const res = await apiGet<PlatformDashboard>(`/platform/dashboard?${w.query}`);
  return (
    <div className="flex flex-col gap-8">
      <h2 className="text-xl font-semibold">ภาพรวมแพลตฟอร์ม</h2>
      <DateRangeForm action="/platform" from={w.from} to={w.to} />
      {!res.ok ? <ErrorBox message={dashboardError(res.status)} /> : <Body d={res.data} />}
    </div>
  );
}

function Body({ d }: { d: PlatformDashboard }) {
  return (
    <>
      <Section id="pstores-h" title="จำนวนร้านค้า">
        <div className="grid gap-3 sm:grid-cols-2">
          <Stat title="ร้านทั้งหมด" value={n(d.stores.total)} />
          <Stat title="ร้านที่ใช้งานอยู่" value={n(d.stores.active)} />
        </div>
      </Section>

      <Section id="phealth-h" title="สถานะบริการ">
        {d.health.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีข้อมูลสถานะบริการ</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-3" data-testid="health-grid">
            {d.health.map((h) => (
              <li key={h.service} className="rounded-lg border p-3 text-sm">
                <p className="font-medium">{h.service}</p>
                <p
                  className={
                    h.status === "UNKNOWN"
                      ? "font-semibold text-amber-700 dark:text-amber-400"
                      : h.status === "DOWN"
                        ? "font-semibold text-destructive"
                        : "font-semibold"
                  }
                >
                  {HEALTH_LABELS[h.status] ?? h.status}
                  {h.status === "UNKNOWN" ? " (UNKNOWN)" : ""}
                </p>
                <p className="text-xs text-muted-foreground">{h.reason}</p>
                <p className="text-xs text-muted-foreground">
                  ตรวจล่าสุด: {h.lastObservedAt ? formatDate(h.lastObservedAt) : "ยังไม่เคยตรวจ"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <PerformanceView perf={d.operations} idPrefix="platform" />

      <Section id="pstore-h" title="ประสิทธิภาพรายร้าน">
        {d.perStore.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีข้อมูลรายร้านในช่วงนี้</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">ประสิทธิภาพรายร้าน</caption>
              <thead>
                <tr className="border-b">
                  {["ร้าน", "รายการ", "สำเร็จ", "ล้มเหลว", "อัตราสำเร็จ"].map((h) => (
                    <th key={h} scope="col" className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.perStore.map((s) => (
                  <tr key={s.merchantId} className="border-b">
                    <td className="p-2">{s.store}</td>
                    <td className="p-2">{n(s.operations)}</td>
                    <td className="p-2">{n(s.success)}</td>
                    <td className="p-2">{n(s.terminalFailure)}</td>
                    <td className="p-2">{rateText(s.successRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {d.costs && (
        <Section id="pcost-h" title="ต้นทุนบริการ">
          <p className="text-sm text-muted-foreground">{d.costs.note}</p>
          <p className="text-xs text-muted-foreground">แต่ละสกุลเงินแสดงแยกกัน ไม่มีการรวมยอดข้ามสกุลเงิน</p>
          {d.costs.groups.length === 0 ? (
            <p className="text-muted-foreground">ยังไม่มีข้อมูลต้นทุน</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">ต้นทุนบริการ</caption>
                <thead>
                  <tr className="border-b">
                    {["ประเภท", "สกุลเงิน", "ชนิดค่า", "หลักฐาน", "จำนวนที่สังเกต", "จำนวนเงิน"].map((h) => (
                      <th key={h} scope="col" className={th}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.costs.groups.map((g, i) => (
                    <tr
                      key={`${g.category}-${g.currency}-${g.valueStatus}-${g.evidenceMode}-${i}`}
                      className="border-b"
                    >
                      <td className="p-2">{g.category}</td>
                      <td className="p-2">{g.currency ?? "-"}</td>
                      <td className="p-2">{VALUE_STATUS_LABELS[g.valueStatus] ?? g.valueStatus}</td>
                      <td className="p-2">
                        {g.evidenceMode === "TEST"
                          ? "TEST (ข้อมูลทดสอบ ไม่ใช่ค่าใช้จ่ายจริง)"
                          : g.evidenceMode}
                      </td>
                      <td className="p-2">{n(g.observations)}</td>
                      <td className="p-2">{costText(g)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}
    </>
  );
}
