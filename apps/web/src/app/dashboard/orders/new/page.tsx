import { Suspense } from "react";
import { OrderCreate } from "@/components/order-create";
import { PageShell } from "@/components/page-shell";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  return <OrderCreate csrfToken={session.csrfToken} />;
}

export default function Page() {
  return (
    <PageShell title="สร้างคำสั่งซื้อ" back={{ href: "/dashboard/orders", label: "รายการคำสั่งซื้อ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
