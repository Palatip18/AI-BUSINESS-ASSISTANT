import { Suspense } from "react";
import { PlatformOverview } from "@/components/platform-overview";
import { LogoutButton } from "@/components/logout-button";
import { ErrorBox, Link, linkClass } from "@/components/page-shell";
import { formatDate } from "@/lib/format";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

type StoreRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  ownerAccountStatus: string;
};

async function Stores() {
  const res = await apiGet<StoreRow[]>("/platform/stores?limit=50");
  if (!res.ok) return <ErrorBox message="โหลดรายชื่อร้านไม่สำเร็จ กรุณาลองใหม่" />;
  if (res.data.length === 0) return <p className="text-muted-foreground">ยังไม่มีร้านค้า</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">รายชื่อร้านค้า</caption>
        <thead>
          <tr className="border-b">
            <th scope="col" className="p-2">
              ร้าน
            </th>
            <th scope="col" className="p-2">
              Slug
            </th>
            <th scope="col" className="p-2">
              สถานะร้าน
            </th>
            <th scope="col" className="p-2">
              สถานะบัญชีเจ้าของ
            </th>
            <th scope="col" className="p-2">
              สร้างเมื่อ
            </th>
          </tr>
        </thead>
        <tbody>
          {res.data.map((s) => (
            <tr key={s.id} className="border-b">
              <td className="p-2">{s.name}</td>
              <td className="p-2 font-mono text-xs">{s.slug}</td>
              <td className="p-2">{s.status}</td>
              <td className="p-2">{s.ownerAccountStatus}</td>
              <td className="p-2 whitespace-nowrap">{formatDate(s.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requireScope("platform");
  const isOwner = session.platformRole === "PLATFORM_OWNER";
  const role = isOwner ? "เจ้าของแพลตฟอร์ม" : "พนักงานแพลตฟอร์ม";
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">ผู้ดูแลแพลตฟอร์ม</h1>
      <p className="text-muted-foreground">บทบาท: {role}</p>
      <p className="text-sm text-muted-foreground">{session.user.email}</p>
      {isOwner && (
        <nav aria-label="เมนูแพลตฟอร์ม" className="flex flex-wrap gap-2">
          <Link href="/platform/staff" className={linkClass}>
            พนักงานแพลตฟอร์ม
          </Link>
          <Link href="/platform/billing" className={linkClass}>
            เครดิตและการเรียกเก็บ
          </Link>
          <Link href="/platform/audit" className={linkClass}>
            ประวัติความปลอดภัยแพลตฟอร์ม
          </Link>
        </nav>
      )}
      <PlatformOverview sp={await searchParams} />
      <h2 className="text-lg font-medium">ร้านค้าทั้งหมด</h2>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Stores />
      </Suspense>
      <LogoutButton csrfToken={session.csrfToken} />
    </main>
  );
}

export default function PlatformPage({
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
