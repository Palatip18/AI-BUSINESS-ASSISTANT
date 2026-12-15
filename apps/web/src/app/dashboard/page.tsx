import { Suspense } from "react";
import { StoreOverview } from "@/components/store-overview";
import { LogoutButton } from "@/components/logout-button";
import { linkClass, Link } from "@/components/page-shell";
import { requireScope } from "@/lib/session";

async function Content({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requireScope("store");
  const isOwner = session.store?.role === "OWNER";
  const role = isOwner ? "เจ้าของร้าน" : "พนักงานร้าน";
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">{session.store?.name}</h1>
      <p className="text-muted-foreground">บทบาท: {role}</p>
      <p className="text-sm text-muted-foreground">{session.user.email}</p>
      <nav aria-label="เมนูร้านค้า" className="flex flex-wrap gap-2">
        <Link href="/dashboard/products" className={linkClass}>
          สินค้าและสต็อก
        </Link>
        <Link href="/dashboard/orders" className={linkClass}>
          คำสั่งซื้อ
        </Link>
        <Link href="/dashboard/settings" className={linkClass}>
          ตั้งค่าร้าน
        </Link>
        <Link href="/dashboard/line" className={linkClass}>
          LINE OA
        </Link>
        <Link href="/dashboard/knowledge" className={linkClass}>
          ฐานความรู้
        </Link>
        <Link href="/dashboard/inbox" className={linkClass}>
          กล่องข้อความ
        </Link>
        <Link href="/dashboard/cases" className={linkClass}>
          เคสลูกค้า
        </Link>
        <Link href="/dashboard/reports" className={linkClass}>
          รายงานประจำวัน
        </Link>
        {isOwner && (
          <Link href="/dashboard/staff" className={linkClass}>
            พนักงาน
          </Link>
        )}
        {isOwner && (
          <Link href="/dashboard/wallet" className={linkClass}>
            เครดิต
          </Link>
        )}
        {isOwner && (
          <Link href="/dashboard/audit" className={linkClass}>
            ประวัติความปลอดภัย
          </Link>
        )}
      </nav>
      <StoreOverview sp={await searchParams} />
      <LogoutButton csrfToken={session.csrfToken} />
    </main>
  );
}

export default function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  return (
    <Suspense fallback={<p className="p-6">กำลังโหลด...</p>}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
