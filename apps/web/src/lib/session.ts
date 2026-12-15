import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export type Session = {
  user: { id: string; email: string };
  scope: "none" | "store" | "platform" | "blocked";
  store?: { id: string; name: string; role: "OWNER" | "STAFF" };
  platformRole?: "PLATFORM_OWNER" | "PLATFORM_STAFF";
  csrfToken: string;
};

export function homeFor(session: Session | null): string {
  if (!session) return "/login";
  if (session.scope === "store") return "/dashboard";
  if (session.scope === "platform") return "/platform";
  if (session.scope === "blocked") return "/blocked";
  return "/onboarding";
}

/** Server-side session read; forwards the browser cookie to the API. Returns null when signed out. */
export async function getServerSession(): Promise<Session | null> {
  // Read cookies first: this marks the render as request-time, so nothing below runs at build time.
  const cookie = (await cookies()).toString();
  const base = process.env.API_BASE_URL;
  if (!base) throw new Error("API_BASE_URL is not configured");
  const res = await fetch(`${base}/auth/session`, {
    headers: { cookie },
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Session lookup failed (${res.status})`);
  return (await res.json()) as Session;
}

/** Fetch the session and redirect unless it has the required scope. */
export async function requireScope<S extends Session["scope"]>(scope: S): Promise<Session> {
  const session = await getServerSession();
  if (!session || session.scope !== scope) redirect(homeFor(session));
  return session;
}
