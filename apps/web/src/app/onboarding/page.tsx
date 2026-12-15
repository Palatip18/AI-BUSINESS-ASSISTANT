import { Suspense } from "react";
import { requireScope } from "@/lib/session";
import { OnboardingForm } from "./onboarding-form";

async function Gate() {
  const session = await requireScope("none");
  return <OnboardingForm csrfToken={session.csrfToken} />;
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<p className="p-6">กำลังโหลด...</p>}>
      <Gate />
    </Suspense>
  );
}
