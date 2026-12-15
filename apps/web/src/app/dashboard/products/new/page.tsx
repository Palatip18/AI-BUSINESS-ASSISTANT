import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { ProductForm } from "@/components/product-form";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  const categories = await apiGet<string[]>("/catalog/categories");
  return (
    <ProductForm categories={categories.ok ? categories.data : []} csrfToken={session.csrfToken} />
  );
}

export default function Page() {
  return (
    <PageShell title="เพิ่มสินค้า" back={{ href: "/dashboard/products", label: "รายการสินค้า" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
