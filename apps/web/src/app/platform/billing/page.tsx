import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { type PendingTopup, PlatformBilling } from "@/components/platform-billing";
import { SimBanner } from "@/components/sim-banner";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";
import { bahtText } from "@/lib/wallet";

type Summary = {
  items: { storeId: string; storeName: string; topupsMinor: number; chargesMinor: number }[];
};

async function Content() {
  const session = await requireScope("platform");
  if (session.platformRole !== "PLATFORM_OWNER") redirect("/platform");
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
  const range = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
  const [topups, summary] = await Promise.all([
    apiGet<PendingTopup[]>("/platform/billing/topups"),
    apiGet<Summary>(`/platform/billing/summary?${range}`),
  ]);
  if (!topups.ok || !summary.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <>
      <SimBanner />
      <PlatformBilling topups={topups.data} csrfToken={session.csrfToken} />
      <section aria-labelledby="sum-h" className="flex flex-col gap-3">
        <h2 id="sum-h" className="text-lg font-medium">
          สรุปรายร้าน 30 วันล่าสุด
        </h2>
        {summary.data.items.length === 0 ? (
          <p className="text-muted-foreground">ยังไม่มีข้อมูล</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">สรุปการเติมและการหักเครดิตรายร้าน</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className="p-2 font-medium">
                    ร้าน
                  </th>
                  <th scope="col" className="p-2 font-medium">
                    เติมเครดิต (บาท)
                  </th>
                  <th scope="col" className="p-2 font-medium">
                    หักค่าบริการ (บาท)
                  </th>
                </tr>
              </thead>
              <tbody>
                {summary.data.items.map((s) => (
                  <tr key={s.storeId} className="border-b">
                    <td className="p-2">{s.storeName}</td>
                    <td className="p-2">{bahtText(s.topupsMinor)}</td>
                    <td className="p-2">{bahtText(s.chargesMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

export default function Page() {
  return (
    <PageShell title="เครดิตและการเรียกเก็บ" back={{ href: "/platform", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
