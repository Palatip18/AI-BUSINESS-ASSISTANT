import { cookies } from "next/headers";

export type ServerResult<T> = { ok: true; data: T } | { ok: false; status: number };

/** Server-side GET against the API, forwarding the browser cookie. */
export async function apiGet<T>(path: string): Promise<ServerResult<T>> {
  const cookie = (await cookies()).toString();
  const base = process.env.API_BASE_URL;
  if (!base) throw new Error("API_BASE_URL is not configured");
  try {
    const res = await fetch(`${base}${path}`, { headers: { cookie }, cache: "no-store" });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, status: 0 };
  }
}
