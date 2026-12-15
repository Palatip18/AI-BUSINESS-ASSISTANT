import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Section } from "@/components/metrics-ui";
import { ErrorBox, Link, PageShell } from "@/components/page-shell";
import {
  DELIVERY_STATE_LABELS,
  moneyText,
  NARRATIVE_LABELS,
  REPORT_STATUS_LABELS,
  type ReportDetail,
} from "@/lib/dashboard";
import { formatDate } from "@/lib/format";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

const METRICS: [string, string, boolean][] = [
  ["confirmedPayments", "การชำระที่ยืนยันแล้ว", false],
  ["paidOrders", "คำสั่งซื้อที่ชำระแล้ว", false],
  ["itemsSold", "จำนวนสินค้าที่ขาย", false],
  ["paidMinor", "ยอดชำระ (บาท)", true],
  ["merchandiseMinor", "ยอดสินค้า (บาท)", true],
  ["shippingMinor", "ค่าจัดส่ง (บาท)", true],
  ["unpaidOrders", "คำสั่งซื้อค้างชำระ", false],
  ["unpaidMinor", "ยอดค้างชำระ (บาท)", true],
  ["shippedOrders", "ส่งแล้ว", false],
  ["readyToShip", "พร้อมส่ง", false],
  ["waitingAddress", "รอที่อยู่", false],
  ["openCases", "เคสที่เปิดอยู่", false],
  ["paymentsToReview", "การชำระที่ต้องตรวจ", false],
];

type OrderRef = { orderId: string; number: string };

function OrderList({ id, title, items }: { id: string; title: string; items: OrderRef[] }) {
  return (
    <Section id={id} title={`${title} (${items.length})`}>
      {items.length === 0 ? (
        <p className="text-muted-foreground">ไม่มีรายการ</p>
      ) : (
        <ul className="flex flex-wrap gap-2 text-sm">
          {items.map((o) => (
            <li key={o.orderId}>
              <Link
                href={`/dashboard/orders/${o.orderId}`}
                className="text-primary hover:underline"
              >
                {o.number}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  await requireScope("store");
  const { id } = await params;
  const res = await apiGet<ReportDetail>(`/store/reports/${encodeURIComponent(id)}`);
  if (!res.ok && (res.status === 404 || res.status === 400)) notFound();
  if (!res.ok) return <ErrorBox message="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่" />;
  const r = res.data;
  const f = r.fulfillmentSnapshot;
  const orders = (x: unknown[] | undefined) => (x ?? []) as OrderRef[];
  const picking = (f.picking ?? []) as { sku: string; name: string; qty: number }[];
  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm text-muted-foreground">
        วันที่ธุรกิจ {r.businessDate.slice(0, 10)} ({r.timezoneSnapshot}) | {formatDate(r.windowStartAt)}{" "}
        ถึง {formatDate(r.cutoffAt)} | สถานะ {REPORT_STATUS_LABELS[r.status] ?? r.status}
      </p>

      <Section id="m-h" title="ตัวเลขสำคัญ">
        <dl className="grid gap-3 sm:grid-cols-3">
          {METRICS.map(([k, name, money]) => {
            const v = r.metrics[k];
            return (
              <div key={k} className="rounded-lg border p-3">
                <dt className="text-sm text-muted-foreground">{name}</dt>
                <dd className="text-xl font-semibold">
                  {typeof v === "number" ? (money ? moneyText(v) : v.toLocaleString("th-TH")) : "-"}
                </dd>
              </div>
            );
          })}
        </dl>
      </Section>

      <Section id="rts-h" title={`พร้อมส่ง (${orders(f.readyToShip).length})`}>
        {orders(f.readyToShip).length === 0 ? (
          <p className="text-muted-foreground">ไม่มีคำสั่งซื้อพร้อมส่ง</p>
        ) : (
          <ul className="flex flex-wrap gap-2 text-sm">
            {orders(f.readyToShip).map((o) => (
              <li key={o.orderId}>
                <Link
                  href={`/dashboard/orders/${o.orderId}`}
                  className="text-primary hover:underline"
                >
                  {o.number}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <h3 className="text-sm font-medium">รายการหยิบสินค้า</h3>
        {picking.length === 0 ? (
          <p className="text-muted-foreground">ไม่มีรายการหยิบสินค้า</p>
        ) : (
          <table className="w-full text-left text-sm">
            <caption className="sr-only">รายการหยิบสินค้า</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-2">
                  SKU
                </th>
                <th scope="col" className="p-2">
                  สินค้า
                </th>
                <th scope="col" className="p-2">
                  จำนวน
                </th>
              </tr>
            </thead>
            <tbody>
              {picking.map((p) => (
                <tr key={p.sku} className="border-b">
                  <td className="p-2 font-mono text-xs">{p.sku}</td>
                  <td className="p-2">{p.name}</td>
                  <td className="p-2">{p.qty.toLocaleString("th-TH")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <OrderList id="unp-h" title="ยังไม่ชำระ" items={orders(f.unpaid)} />
      <OrderList id="adr-h" title="รอที่อยู่จัดส่ง" items={orders(f.missingAddress)} />
      <OrderList id="exc-h" title="รายการผิดปกติ" items={orders(f.exceptions)} />

      <Section id="nar-h" title="ข้อความสรุป">
        <p className="text-sm font-medium">
          สถานะ: {NARRATIVE_LABELS[r.narrativeStatus] ?? r.narrativeStatus}
        </p>
        {r.narrative ? (
          <p className="whitespace-pre-wrap rounded-lg border p-3 text-sm">{r.narrative}</p>
        ) : (
          <p className="text-muted-foreground">ไม่มีข้อความสรุป</p>
        )}
      </Section>

      <Section id="del-h" title="การส่งรายงาน">
        {r.deliveries.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีการส่งรายงาน</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {r.deliveries.map((d, i) => (
              <li key={i} className="rounded-lg border p-3">
                {d.recipient?.displayLabel ?? "ผู้รับ"}: {DELIVERY_STATE_LABELS[d.state] ?? d.state}{" "}
                (พยายาม {d.attemptCount} ครั้ง
                {d.sentAt ? `, ส่งเมื่อ ${formatDate(d.sentAt)}` : ""}
                {d.lastErrorCode ? `, รหัสข้อผิดพลาด ${d.lastErrorCode}` : ""})
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageShell
      title="รายงานประจำวัน"
      back={{ href: "/dashboard/reports", label: "กลับไปรายการรายงาน" }}
    >
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content params={params} />
      </Suspense>
    </PageShell>
  );
}
