import { Suspense } from "react";
import { AcceptInvite } from "@/components/accept-invite";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { getServerSession } from "@/lib/session";

async function Gate({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  if (typeof token !== "string" || !token) return <ErrorBox message="ลิงก์คำเชิญไม่ถูกต้อง" />;
  const session = await getServerSession();
  return (
    <AcceptInvite
      kind="store"
      token={token}
      csrfToken={session?.csrfToken ?? null}
      signedInAs={session?.user.email ?? null}
    />
  );
}

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  return (
    <PageShell title="คำเชิญเข้าร่วมร้านค้า">
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Gate searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
