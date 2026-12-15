export type ApiResult<T> =
  { ok: true; status: number; data: T } | { ok: false; status: number; message: string };

export function postJson<T = unknown>(path: string, body?: unknown, csrfToken?: string) {
  return sendJson<T>("POST", path, body, csrfToken);
}

/** Client-side JSON request to the same-origin /api proxy. Cookies are HttpOnly and sent automatically. */
export async function sendJson<T = unknown>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  csrfToken?: string,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (csrfToken) headers["x-csrf-token"] = csrfToken;
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (res.ok) return { ok: true, status: res.status, data: data as T };
    const message = data && typeof data.message === "string" ? data.message : "";
    return { ok: false, status: res.status, message: message || statusMessage(res.status) };
  } catch {
    return { ok: false, status: 0, message: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่" };
  }
}

function statusMessage(status: number): string {
  if (status === 429) return "ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่";
  if (status === 401) return "อีเมลหรือรหัสผ่านไม่ถูกต้อง";
  return "เกิดข้อผิดพลาด กรุณาลองใหม่";
}
