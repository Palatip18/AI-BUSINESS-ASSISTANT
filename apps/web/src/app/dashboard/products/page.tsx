import { Suspense } from "react";
import { selectClass } from "@/components/auth-ui";
import { ErrorBox, Link, linkClass, PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import type { Product } from "@/lib/catalog";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

type Params = { search?: string; category?: string; status?: string; page?: string };
const inputClass =
  "h-10 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

async function Content({ searchParams }: { searchParams: Promise<Params> }) {
  await requireScope("store");
  const sp = await searchParams;
  const status = sp.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE";
  const page = Math.max(1, Number(sp.page) || 1);
  const query = new URLSearchParams({ status, page: String(page), pageSize: "20" });
  if (sp.search) query.set("search", sp.search);
  if (sp.category) query.set("category", sp.category);
  const [list, categories] = await Promise.all([
    apiGet<{ items: Product[]; total: number; page: number; pageSize: number }>(
      `/catalog/products?${query}`,
    ),
    apiGet<string[]>("/catalog/categories"),
  ]);
  if (!list.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  const { items, total, pageSize } = list.data;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => {
    const q = new URLSearchParams(query);
    q.set("page", String(p));
    q.delete("pageSize");
    return `/dashboard/products?${q}`;
  };

  return (
    <>
      <form method="get" className="flex flex-wrap items-end gap-3" role="search">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="search" className="text-sm font-medium">
            ค้นหา
          </label>
          <input
            id="search"
            name="search"
            defaultValue={sp.search ?? ""}
            placeholder="ชื่อสินค้าหรือ SKU"
            className={inputClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="category" className="text-sm font-medium">
            หมวดหมู่
          </label>
          <select
            id="category"
            name="category"
            defaultValue={sp.category ?? ""}
            className={selectClass}
          >
            <option value="">ทั้งหมด</option>
            {(categories.ok ? categories.data : []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="status" className="text-sm font-medium">
            สถานะ
          </label>
          <select id="status" name="status" defaultValue={status} className={selectClass}>
            <option value="ACTIVE">ใช้งานอยู่</option>
            <option value="ARCHIVED">เก็บถาวร</option>
          </select>
        </div>
        <Button type="submit" size="lg">
          ค้นหา
        </Button>
      </form>

      {items.length === 0 ? (
        <p className="text-muted-foreground">ไม่พบสินค้า</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">รายการสินค้า</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-2">
                  ชื่อสินค้า
                </th>
                <th scope="col" className="p-2">
                  หมวดหมู่
                </th>
                <th scope="col" className="p-2">
                  จำนวน SKU
                </th>
                <th scope="col" className="p-2">
                  พร้อมขายรวม
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-b">
                  <td className="p-2">
                    <Link
                      href={`/dashboard/products/${p.id}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {p.name}
                    </Link>
                  </td>
                  <td className="p-2">{p.category ?? "-"}</td>
                  <td className="p-2">{p.variants.length}</td>
                  <td className="p-2">{p.variants.reduce((s, v) => s + v.stock.available, 0)}</td>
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
    <PageShell title="สินค้าและสต็อก" back={{ href: "/dashboard", label: "กลับ" }}>
      <div>
        <Link href="/dashboard/products/new" className={linkClass}>
          เพิ่มสินค้า
        </Link>
      </div>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
