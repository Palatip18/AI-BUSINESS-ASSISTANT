import { ErrorBox, Link } from "@/components/page-shell";
import { SimBanner } from "@/components/sim-banner";
import { DateRangeForm, PerformanceView, Section, Stat } from "@/components/metrics-ui";
import { dashboardError, moneyText, type StoreDashboard, windowFromParams } from "@/lib/dashboard";
import { stateLabel } from "@/lib/orders";
import { apiGet } from "@/lib/server-api";
import { CATEGORY_LABELS, label } from "@/lib/wallet";

const n = (v: number) => v.toLocaleString("th-TH");

export async function StoreOverview({ sp }: { sp: { from?: string; to?: string } }) {
  const w = windowFromParams(sp);
  const res = await apiGet<StoreDashboard>(`/store/dashboard?${w.query}`);
  return (
    <div className="flex flex-col gap-8">
      <h2 className="text-xl font-semibold">ภาพรวมร้าน</h2>
      <DateRangeForm action="/dashboard" from={w.from} to={w.to} />
      {!res.ok ? <ErrorBox message={dashboardError(res.status)} /> : <Body d={res.data} />}
    </div>
  );
}

function Body({ d }: { d: StoreDashboard }) {
  const orderRows = Object.entries(d.orders);
  const line = d.connection.line;
  return (
    <>
      <Section id="sales-h" title="ยอดขาย">
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat
            title="ยอดชำระที่ยืนยันแล้ว"
            value={moneyText(d.sales.paidMinor)}
            note="บาท (รวมค่าจัดส่ง)"
          />
          <Stat
            title="ยอดสินค้า"
            value={moneyText(d.sales.merchandiseMinor)}
            note="บาท (ไม่รวมค่าจัดส่ง)"
          />
          <Stat title="ค่าจัดส่ง" value={moneyText(d.sales.shippingMinor)} note="บาท" />
          <Stat title="จำนวนการชำระ" value={n(d.sales.confirmedPayments)} note="รายการ" />
        </div>
        <Stat
          title="ยอดค้างชำระ"
          value={moneyText(d.unpaidMinor)}
          note="บาท"
          href="/dashboard/orders?state=RESERVED_WAITING_PAYMENT"
          Link={Link}
        />
      </Section>

      <Section id="orders-h" title="คำสั่งซื้อตามสถานะ">
        {orderRows.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีคำสั่งซื้อในช่วงนี้</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-3">
            {orderRows.map(([state, v]) => (
              <li key={state} className="rounded-lg border p-3 text-sm">
                <Link
                  href={`/dashboard/orders?state=${encodeURIComponent(state)}`}
                  className="text-primary hover:underline"
                >
                  {stateLabel(state)}
                </Link>
                : {n(v.orders)} รายการ ({moneyText(v.totalMinor)} บาท)
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="inv-h" title="สินค้าคงคลัง">
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat
            title="ตัวเลือกสินค้าที่เปิดขาย"
            value={n(d.inventory.activeVariants)}
            href="/dashboard/products"
            Link={Link}
          />
          <Stat title="พร้อมขาย" value={n(d.inventory.unsold)} />
          <Stat title="จองอยู่" value={n(d.inventory.reserved)} />
          <Stat title="สินค้าหมด" value={n(d.inventory.outOfStockVariants)} />
        </div>
      </Section>

      <Section id="work-h" title="งานที่ต้องดำเนินการ">
        <div className="grid gap-3 sm:grid-cols-5">
          <Stat title="เคสที่เปิดอยู่" value={n(d.work.openCases)} href="/dashboard/cases" Link={Link} />
          <Stat
            title="การชำระที่ต้องตรวจ"
            value={n(d.work.paymentsToReview)}
            href="/dashboard/orders"
            Link={Link}
          />
          <Stat
            title="แชตที่พนักงานรับช่วง"
            value={n(d.work.conversationsInTakeover)}
            href="/dashboard/inbox"
            Link={Link}
          />
          <Stat
            title="พร้อมส่ง"
            value={n(d.work.readyToShip)}
            href="/dashboard/orders?state=READY_TO_SHIP"
            Link={Link}
          />
          <Stat
            title="รอที่อยู่"
            value={n(d.work.waitingAddress)}
            href="/dashboard/orders?state=PAID_WAITING_ADDRESS"
            Link={Link}
          />
        </div>
      </Section>

      <Section id="act-h" title="กิจกรรม">
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat
            title="แชตที่ใช้งาน"
            value={n(d.activity.activeConversations)}
            href="/dashboard/inbox"
            Link={Link}
          />
          <Stat title="ข้อความขาเข้า" value={n(d.activity.inboundMessages)} />
          <Stat title="ข้อความจาก AI" value={n(d.activity.aiMessages)} />
          <Stat title="การทำงานของ AI" value={n(d.activity.aiRuns)} />
        </div>
        <p className="text-sm text-muted-foreground">
          ผลการทำงาน AI:{" "}
          {Object.entries(d.activity.aiRunOutcomes).length === 0
            ? "ไม่มีข้อมูล"
            : Object.entries(d.activity.aiRunOutcomes)
                .map(([k, v]) => `${k} ${n(v)}`)
                .join(", ")}
          {" | "}ค้นฐานความรู้: พบ {n(d.activity.ragOutcomes.FOUND ?? 0)}, ไม่พบ{" "}
          {n(d.activity.ragOutcomes.NO_MATCH ?? 0)}
        </p>
        {d.activity.toolOutcomes.length > 0 && (
          <ul className="text-sm text-muted-foreground">
            {d.activity.toolOutcomes.map((t) => (
              <li key={`${t.tool}-${t.outcome}`}>
                เครื่องมือ {t.tool}: {t.outcome} {n(t.calls)} ครั้ง
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="conn-h" title="สถานะการเชื่อมต่อ">
        <p className="text-sm">
          AI: <strong>{d.connection.aiEnabled ? "เปิด" : "ปิด"}</strong> | LINE OA:{" "}
          <strong>{line === "NOT_CONNECTED" ? "ยังไม่เชื่อมต่อ" : `สถานะ ${line}`}</strong>{" "}
          <Link href="/dashboard/line" className="text-primary underline underline-offset-4">
            ตั้งค่า LINE
          </Link>
        </p>
      </Section>

      <PerformanceView perf={d.performance} idPrefix="store" />

      {d.credits && (
        <Section id="credits-h" title="เครดิต">
          <SimBanner />
          <p className="text-sm font-medium">SIMULATED: {d.credits.label}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat title="เครดิตคงเหลือ" value={moneyText(d.credits.balanceMinor)} />
            <Stat title="เครดิตที่กันไว้" value={moneyText(d.credits.heldMinor)} />
            <Stat
              title="เครดิตใช้ได้"
              value={moneyText(d.credits.availableMinor)}
              href="/dashboard/wallet"
              Link={Link}
            />
          </div>
          {d.credits.usageByCategory.length === 0 ? (
            <p className="text-muted-foreground">ยังไม่มีการใช้เครดิตในช่วงนี้</p>
          ) : (
            <ul className="text-sm">
              {d.credits.usageByCategory.map((u) => (
                <li key={u.category}>
                  {label(CATEGORY_LABELS, u.category)}: {n(u.units)} หน่วย,{" "}
                  {moneyText(u.chargeMinor)} บาท
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </>
  );
}
