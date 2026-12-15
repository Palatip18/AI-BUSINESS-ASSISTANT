import { notFound } from "next/navigation";
import { Suspense } from "react";
import { OrderDetail } from "@/components/order-detail";
import { ErrorBox, PageShell } from "@/components/page-shell";
import type { Order } from "@/lib/orders";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireScope("store");
  const { id } = await params;
  const order = await apiGet<Order>(`/orders/${encodeURIComponent(id)}`);
  if (!order.ok) {
    if (order.status === 404 || order.status === 400) notFound();
    return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  }
  return (
    <OrderDetail
      order={order.data}
      isOwner={session.store?.role === "OWNER"}
      csrfToken={session.csrfToken}
    />
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageShell title="รายละเอียดคำสั่งซื้อ" back={{ href: "/dashboard/orders", label: "รายการคำสั่งซื้อ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content params={params} />
      </Suspense>
    </PageShell>
  );
}
