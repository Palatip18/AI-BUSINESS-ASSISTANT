import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getServerSession, homeFor } from "@/lib/session";

async function Redirector(): Promise<never> {
  redirect(homeFor(await getServerSession()));
}

export default function Home() {
  return (
    <Suspense fallback={<p className="p-6">กำลังโหลด...</p>}>
      <Redirector />
    </Suspense>
  );
}
