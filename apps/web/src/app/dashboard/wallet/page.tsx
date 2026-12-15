import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ErrorBox, Link, PageShell } from "@/components/page-shell";
import { SimBanner } from "@/components/sim-banner";
import { type Topup, WalletActions } from "@/components/wallet-actions";
import { formatDate } from "@/lib/format";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";
import { bahtText, CATEGORY_LABELS, label, LEDGER_KIND_LABELS, signedBaht } from "@/lib/wallet";

type Wallet = {
  balanceMinor: number;
  heldMinor: number;
  availableMinor: number;
  aiEnabled: boolean;
  addons: { slipCheck: boolean };
};
type LedgerItem = {
  id: string;
  kind: string;
  balanceDelta: number;
  heldDelta: number;
  createdAt: string;
};
type Ledger = { items: LedgerItem[]; total: number; page: number; pageSize: number };
type Usage = { items: { day: string; category: string; units: number; chargeMinor: number }[] };
type Rates = {
  items: {
    provider: string;
    model: string;
    category: string;
    version: number;
    unit: string;
    unitsPerPrice: number;
    priceMinor: number;
    effectiveFrom: string;
  }[];
};

const th = "p-2 font-medium";

function Card({ title, value }: { title: string; value: number }) {
  return (
    <section aria-label={title} className="rounded-lg border p-4">
      <h2 className="text-sm text-muted-foreground">{title}</h2>
      <p className="text-2xl font-semibold">{bahtText(value)}</p>
    </section>
  );
}

function Pager({ page, pages }: { page: number; pages: number }) {
  return (
    <nav aria-label="เลือกหน้า" className="flex items-center gap-3 text-sm">
      {page > 1 && (
        <Link href={`/dashboard/wallet?page=${page - 1}`} className="text-primary hover:underline">
          ← ก่อนหน้า
        </Link>
      )}
      <span>
        หน้า {page} / {pages}
      </span>
      {page < pages && (
        <Link href={`/dashboard/wallet?page=${page + 1}`} className="text-primary hover:underline">
          ถัดไป →
        </Link>
      )}
    </nav>
  );
}

async function Content({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const session = await requireScope("store");
  if (session.store?.role !== "OWNER") redirect("/dashboard");
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const [wallet, ledger, usage, rates, topups] = await Promise.all([
    apiGet<Wallet>("/wallet"),
    apiGet<Ledger>(`/wallet/ledger?page=${page}&pageSize=20`),
    apiGet<Usage>("/wallet/usage"),
    apiGet<Rates>("/wallet/rates"),
    apiGet<Topup[]>("/wallet/topups"),
  ]);
  if (!wallet.ok || !ledger.ok || !usage.ok || !rates.ok || !topups.ok)
    return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  const pages = Math.max(1, Math.ceil(ledger.data.total / ledger.data.pageSize));
  const w = wallet.data;

  return (
    <>
      <SimBanner />
      <div className="grid gap-3 sm:grid-cols-3">
        <Card title="เครดิตคงเหลือ" value={w.balanceMinor} />
        <Card title="เครดิตที่กันไว้" value={w.heldMinor} />
        <Card title="เครดิตใช้ได้" value={w.availableMinor} />
      </div>
      <p className="text-sm text-muted-foreground">
        เติมเครดิตแล้ว AI จะไม่เปิดอัตโนมัติ สถานะ AI ของร้าน: {w.aiEnabled ? "เปิด" : "ปิด"}
      </p>

      <section aria-labelledby="rates-h" className="flex flex-col gap-3">
        <h2 id="rates-h" className="text-lg font-medium">
          อัตราค่าบริการ
        </h2>
        <p className="text-sm text-muted-foreground">
          ตรวจสอบอัตราก่อนใช้งาน (อัตราสาธิต ไม่ใช่ราคาเชิงพาณิชย์)
        </p>
        {rates.data.items.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีการประกาศอัตราค่าบริการ</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">อัตราค่าบริการ</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>
                    บริการ
                  </th>
                  <th scope="col" className={th}>
                    ผู้ให้บริการ / โมเดล
                  </th>
                  <th scope="col" className={th}>
                    อัตรา (เครดิตจำลอง)
                  </th>
                  <th scope="col" className={th}>
                    มีผลตั้งแต่
                  </th>
                </tr>
              </thead>
              <tbody>
                {rates.data.items.map((r) => (
                  <tr
                    key={`${r.provider}-${r.model}-${r.category}-${r.version}`}
                    className="border-b"
                  >
                    <td className="p-2">{label(CATEGORY_LABELS, r.category)}</td>
                    <td className="p-2">
                      {r.provider} / {r.model}
                    </td>
                    <td className="p-2">
                      {bahtText(r.priceMinor)} บาท ต่อ {r.unitsPerPrice.toLocaleString("th-TH")}{" "}
                      {r.unit}
                    </td>
                    <td className="p-2 whitespace-nowrap">{formatDate(r.effectiveFrom)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <WalletActions
        topups={topups.data}
        slipCheck={w.addons.slipCheck}
        csrfToken={session.csrfToken}
      />

      <section aria-labelledby="usage-h" className="flex flex-col gap-3">
        <h2 id="usage-h" className="text-lg font-medium">
          การใช้งาน 30 วันล่าสุด
        </h2>
        {usage.data.items.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีการใช้งาน</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">การใช้งานรายวัน</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>
                    วัน
                  </th>
                  <th scope="col" className={th}>
                    บริการ
                  </th>
                  <th scope="col" className={th}>
                    หน่วย
                  </th>
                  <th scope="col" className={th}>
                    ค่าบริการ (บาท)
                  </th>
                </tr>
              </thead>
              <tbody>
                {usage.data.items.map((u) => (
                  <tr key={`${u.day}-${u.category}`} className="border-b">
                    <td className="p-2 whitespace-nowrap">{u.day.slice(0, 10)}</td>
                    <td className="p-2">{label(CATEGORY_LABELS, u.category)}</td>
                    <td className="p-2">{u.units.toLocaleString("th-TH")}</td>
                    <td className="p-2">{bahtText(u.chargeMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="ledger-h" className="flex flex-col gap-3">
        <h2 id="ledger-h" className="text-lg font-medium">
          ประวัติเครดิต
        </h2>
        {ledger.data.items.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีรายการ</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">ประวัติเครดิต</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>
                    เวลา
                  </th>
                  <th scope="col" className={th}>
                    ประเภท
                  </th>
                  <th scope="col" className={th}>
                    ยอดคงเหลือ (บาท)
                  </th>
                  <th scope="col" className={th}>
                    ยอดกันไว้ (บาท)
                  </th>
                </tr>
              </thead>
              <tbody>
                {ledger.data.items.map((l) => (
                  <tr key={l.id} className="border-b">
                    <td className="p-2 whitespace-nowrap">{formatDate(l.createdAt)}</td>
                    <td className="p-2">{label(LEDGER_KIND_LABELS, l.kind)}</td>
                    <td className="p-2">{signedBaht(l.balanceDelta)}</td>
                    <td className="p-2">{signedBaht(l.heldDelta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} pages={pages} />
      </section>
    </>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  return (
    <PageShell title="เครดิต" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
