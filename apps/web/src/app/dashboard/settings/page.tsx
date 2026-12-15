import { Suspense } from "react";
import { ErrorBox, PageShell } from "@/components/page-shell";
import { apiGet } from "@/lib/server-api";
import { requireScope } from "@/lib/session";
import { type StoreSettings, SettingsForm } from "./settings-form";

async function Content() {
  const session = await requireScope("store");
  const res = await apiGet<StoreSettings>("/store/settings");
  if (!res.ok) return <ErrorBox message="โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่" />;
  return (
    <SettingsForm
      settings={res.data}
      canEdit={session.store?.role === "OWNER"}
      csrfToken={session.csrfToken}
    />
  );
}

export default function Page() {
  return (
    <PageShell title="ตั้งค่าร้าน" back={{ href: "/dashboard", label: "กลับ" }}>
      <Suspense fallback={<p>กำลังโหลด...</p>}>
        <Content />
      </Suspense>
    </PageShell>
  );
}
