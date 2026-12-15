import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { ProductDetail } from "@/components/product-detail";
import type { Movement, Product } from "@/lib/catalog";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireScope("store");
  const { id } = await params;
  const product = await apiGet<Product>(`/catalog/products/${encodeURIComponent(id)}`);
  if (!product.ok) {
    if (product.status === 404 || product.status === 400) notFound();
    return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  }
  const lists = await Promise.all(
    product.data.variants.map((v) => apiGet<Movement[]>(`/catalog/variants/${v.id}/movements`)),
  );
  const movements = Object.fromEntries(
    product.data.variants.map((v, i) => {
      const r = lists[i];
      return [v.id, r?.ok ? r.data : []];
    }),
  );
  return (
    <ProductDetail product={product.data} movements={movements} csrfToken={session.csrfToken} />
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageShell title="รายละเอียดสินค้า" back={{ href: "/dashboard/products", label: "รายการสินค้า" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content params={params} />
      </Suspense>
    </PageShell>
  );
}
