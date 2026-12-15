import type { ReactNode } from "react";
import { type Performance, msText, rateText } from "@/lib/dashboard";

const th = "p-2 font-medium";

export function Stat({
  title,
  value,
  note,
  href,
  Link,
}: {
  title: string;
  value: ReactNode;
  note?: string;
  href?: string;
  Link?: React.ComponentType<{ href: string; className?: string; children: ReactNode }>;
}) {
  return (
    <section aria-label={title} className="rounded-lg border p-3">
      <h3 className="text-sm text-muted-foreground">{title}</h3>
      <p className="text-xl font-semibold">{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {href && Link && (
        <Link href={href} className="text-xs text-primary hover:underline">
          ดูรายละเอียด
        </Link>
      )}
    </section>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-medium">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function PerformanceView({ perf, idPrefix }: { perf: Performance; idPrefix: string }) {
  const max = Math.max(1, ...perf.daily.map((d) => d.success + d.terminalFailure + d.other));
  return (
    <>
      <Section id={`${idPrefix}-perf`} title="ประสิทธิภาพตามประเภทการทำงาน">
        <p className="text-sm text-muted-foreground">
          รวม: {perf.totals.operations.toLocaleString("th-TH")} รายการ อัตราสำเร็จ{" "}
          {rateText(perf.totals.successRate)}
        </p>
        {perf.byType.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีข้อมูลการทำงานในช่วงนี้</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">ประสิทธิภาพตามประเภทการทำงาน</caption>
              <thead>
                <tr className="border-b">
                  {[
                    "บริการ",
                    "ประเภท",
                    "รายการ",
                    "สำเร็จ",
                    "ล้มเหลว",
                    "รอ",
                    "อัตราสำเร็จ",
                    "เฉลี่ย",
                    "p95",
                  ].map((h) => (
                    <th key={h} scope="col" className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {perf.byType.map((r) => (
                  <tr key={`${r.service}-${r.operationType}`} className="border-b">
                    <td className="p-2">{r.service}</td>
                    <td className="p-2">{r.operationType}</td>
                    <td className="p-2">{r.operations.toLocaleString("th-TH")}</td>
                    <td className="p-2">{r.success.toLocaleString("th-TH")}</td>
                    <td className="p-2">{r.terminalFailure.toLocaleString("th-TH")}</td>
                    <td className="p-2">{(r.pending ?? 0).toLocaleString("th-TH")}</td>
                    <td className="p-2">{rateText(r.successRate)}</td>
                    <td className="p-2 whitespace-nowrap">{msText(r.meanMs)}</td>
                    <td className="p-2 whitespace-nowrap">{msText(r.p95Ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id={`${idPrefix}-reasons`} title="สาเหตุที่ไม่สำเร็จ">
        {perf.reasons.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีรายการที่ไม่สำเร็จในช่วงนี้</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">สาเหตุที่ไม่สำเร็จ</caption>
              <thead>
                <tr className="border-b">
                  {["บริการ", "ประเภท", "ผลลัพธ์", "รหัสสาเหตุ", "รายการ"].map((h) => (
                    <th key={h} scope="col" className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {perf.reasons.map((r) => (
                  <tr
                    key={`${r.service}-${r.operationType}-${r.outcome}-${r.reasonCode}`}
                    className="border-b"
                  >
                    <td className="p-2">{r.service}</td>
                    <td className="p-2">{r.operationType}</td>
                    <td className="p-2">{r.outcome}</td>
                    <td className="p-2 font-mono text-xs">{r.reasonCode}</td>
                    <td className="p-2">{r.operations.toLocaleString("th-TH")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section id={`${idPrefix}-daily`} title="แนวโน้มรายวัน">
        {perf.daily.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีข้อมูลรายวัน</p>
        ) : (
          <>
            <p className="flex gap-4 text-xs">
              <span>
                <span aria-hidden className="inline-block size-2 bg-emerald-600" /> สำเร็จ
              </span>
              <span>
                <span aria-hidden className="inline-block size-2 bg-red-600" /> ล้มเหลว
              </span>
              <span>
                <span aria-hidden className="inline-block size-2 bg-zinc-400" /> อื่น ๆ
              </span>
            </p>
            <ul className="flex flex-col gap-1.5">
              {perf.daily.map((d) => {
                const total = d.success + d.terminalFailure + d.other;
                const w = (n: number) => `${(n / max) * 100}%`;
                return (
                  <li key={d.day} className="flex items-center gap-2 text-xs">
                    <span className="w-24 shrink-0">{d.day.slice(0, 10)}</span>
                    <div
                      className="flex h-4 flex-1 overflow-hidden rounded bg-muted"
                      role="img"
                      aria-label={`${d.day.slice(0, 10)} สำเร็จ ${d.success} ล้มเหลว ${d.terminalFailure} อื่น ๆ ${d.other}`}
                    >
                      <div className="bg-emerald-600" style={{ width: w(d.success) }} />
                      <div className="bg-red-600" style={{ width: w(d.terminalFailure) }} />
                      <div className="bg-zinc-400" style={{ width: w(d.other) }} />
                    </div>
                    <span className="w-10 text-right">{total}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Section>
    </>
  );
}

export function DateRangeForm({ action, from, to }: { action: string; from: string; to: string }) {
  const cls =
    "h-10 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <form method="get" action={action} role="search" className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="from" className="text-sm font-medium">
          ตั้งแต่วันที่
        </label>
        <input id="from" name="from" type="date" defaultValue={from} className={cls} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="to" className="text-sm font-medium">
          ถึงวันที่
        </label>
        <input id="to" name="to" type="date" defaultValue={to} className={cls} />
      </div>
      <button
        type="submit"
        className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
      >
        ดูข้อมูล
      </button>
    </form>
  );
}
