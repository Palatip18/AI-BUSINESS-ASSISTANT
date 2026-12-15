import { Suspense } from "react";
import { selectClass } from "@/components/auth-ui";
import { ErrorBox, Link, linkClass, PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { formatDate, satangToBaht } from "@/lib/format";
import { type OrderListItem, STATE_LABELS, stateLabel } from "@/lib/orders";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

type Params = { state?: string; page?: string };

async function Content({ searchParams }: { searchParams: Promise<Params> }) {
  await requireScope("store");
  const sp = await searchParams;
  const state = sp.state && sp.state in STATE_LABELS ? sp.state : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const query = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (state) query.set("state", state);
  const list = await apiGet<{ items: OrderListItem[]; total: number; pageSize: number }>(
    `/orders?${query}`,
  );
  if (!list.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  const { items, total, pageSize } = list.data;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => {
    const q = new URLSearchParams();
    if (state) q.set("state", state);
    q.set("page", String(p));
    return `/dashboard/orders?${q}`;
  };

  return (
    <>
      <form method="get" className="flex flex-wrap items-end gap-3" role="search">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="state" className="text-sm font-medium">
            สถานะ
          </label>
          <select id="state" name="state" defaultValue={state} className={selectClass}>
            <option value="">ทั้งหมด</option>
            {Object.entries(STATE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" size="lg">
          กรอง
        </Button>
      </form>

      {items.length === 0 ? (
        <p className="text-muted-foreground">ไม่พบคำสั่งซื้อ</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">รายการคำสั่งซื้อ</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-2">
                  เลขที่
                </th>
                <th scope="col" className="p-2">
                  ลูกค้า
                </th>
                <th scope="col" className="p-2">
                  สถานะ
                </th>
                <th scope="col" className="p-2">
                  ยอดรวม (บาท)
                </th>
                <th scope="col" className="p-2">
                  สร้างเมื่อ
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id} className="border-b">
                  <td className="p-2">
                    <Link
                      href={`/dashboard/orders/${o.id}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {o.number}
                    </Link>
                  </td>
                  <td className="p-2">{o.customer.displayName}</td>
                  <td className="p-2">
                    {stateLabel(o.state)}
                    {o.issue && (
                      <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive">
                        มีปัญหา
                      </span>
                    )}
                  </td>
                  <td className="p-2">{satangToBaht(o.totalMinor)}</td>
                  <td className="p-2">{formatDate(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="เปลี่ยนหน้า" className="flex items-center gap-3 text-sm">
        {page > 1 && (
          <Link href={href(page - 1)} className={linkClass}>
            ก่อนหน้า
          </Link>
        )}
        <span>
          หน้า {page} / {pages} (ทั้งหมด {total} รายการ)
        </span>
        {page < pages && (
          <Link href={href(page + 1)} className={linkClass}>
            ถัดไป
          </Link>
        )}
      </nav>
    </>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Params> }) {
  return (
    <PageShell title="คำสั่งซื้อ" back={{ href: "/dashboard", label: "กลับ" }}>
      <div>
        <Link href="/dashboard/orders/new" className={linkClass}>
          สร้างคำสั่งซื้อ
        </Link>
      </div>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
