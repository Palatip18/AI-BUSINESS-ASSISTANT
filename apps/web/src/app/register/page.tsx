import { Suspense } from "react";
import { RegisterForm } from "./register-form";

export default function RegisterPage() {
  return (
    <Suspense fallback={<p className="p-6">กำลังโหลด...</p>}>
      <RegisterForm />
    </Suspense>
  );
}
