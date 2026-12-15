import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { type Invitation, type Member, StaffManager } from "@/components/staff-manager";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("store");
  if (session.store?.role !== "OWNER") redirect("/dashboard");
  const [members, invitations] = await Promise.all([
    apiGet<Member[]>("/store/members"),
    apiGet<Invitation[]>("/store/invitations"),
  ]);
  if (!members.ok || !invitations.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <StaffManager
      apiBase="/store"
      membersPath="members"
      invitePage="/invite"
      members={members.data}
      invitations={invitations.data}
      csrfToken={session.csrfToken}
    />
  );
}

export default function Page() {
  return (
    <PageShell title="พนักงาน" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
