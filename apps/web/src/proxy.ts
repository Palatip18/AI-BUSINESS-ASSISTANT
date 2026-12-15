import { type NextRequest, NextResponse } from "next/server";
import { buildCsp, newNonce } from "./lib/security-headers";

export function proxy(request: NextRequest) {
  const nonce = newNonce();
  const dev = process.env.NODE_ENV !== "production";
  const csp = buildCsp({ nonce, dev });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set("Content-Security-Policy", csp);

  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
