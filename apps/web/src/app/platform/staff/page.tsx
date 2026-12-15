import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { type Invitation, type Member, StaffManager } from "@/components/staff-manager";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";

async function Content() {
  const session = await requireScope("platform");
  if (session.platformRole !== "PLATFORM_OWNER") redirect("/platform");
  const [members, invitations] = await Promise.all([
    apiGet<Member[]>("/platform/staff"),
    apiGet<Invitation[]>("/platform/invitations"),
  ]);
  if (!members.ok || !invitations.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <StaffManager
      apiBase="/platform"
      membersPath="staff"
      invitePage="/platform-invite"
      members={members.data}
      invitations={invitations.data}
      csrfToken={session.csrfToken}
    />
  );
}

export default function Page() {
  return (
    <PageShell title="พนักงานแพลตฟอร์ม" back={{ href: "/platform", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
