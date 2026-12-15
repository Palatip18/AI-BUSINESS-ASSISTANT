/**
 * AC-31 integration test against the real API + PostgreSQL test DB (MOCK LINE, no live provider).
 * Captures everything written through Nest Logger, console methods, process.stdout and process.stderr during a
 * sensitive flow (login, LINE connect, credential replacement, failed login, bad-signature webhook, report
 * generate) and asserts no secret, token, password, session cookie, Authorization header value or LINE
 * credential is emitted. Synthetic data only.
 */
import { jest, afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Logger } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import { signLineBody } from "../line/line-signature.js";
import {
  as,
  ORIGIN,
  type Session,
  startApp,
  type TestContext,
  uniqueEmail,
} from "../testing/http.js";

let ctx: TestContext;
const runId = randomUUID().slice(0, 8);
const PASSWORD = `LogScan-Passw0rd-${runId}-!`;
const WRONG_PASSWORD = `LogScan-WrongPass-${runId}-!`;
const SECRET_1 = `LogScanSecretOne${randomBytes(10).toString("hex")}`;
const BOT_1 = `U${randomBytes(16).toString("hex")}`;
const TOKEN_1 = `mock-token:${BOT_1}`;
const SECRET_2 = `LogScanSecretTwo${randomBytes(10).toString("hex")}`;
const BOT_2 = `U${randomBytes(16).toString("hex")}`;
const TOKEN_2 = `mock-token:${BOT_2}`;
const AUTH_HEADER_1 = `Bearer LogScan-Authorization-Header-One-${runId}`;
const AUTH_HEADER_2 = `Bearer LogScan-Authorization-Header-Two-${runId}`;
const AUTH_HEADER_3 = `Bearer LogScan-Authorization-Header-Three-${runId}`;

interface Capture {
  output: string[];
  stop: () => void;
}

function startCapture(): Capture {
  const output: string[] = [];
  const spies: { mockRestore: () => void }[] = [];
  const push = (...args: unknown[]) => {
    output.push(
      args
        .map((a) => {
          if (typeof a === "string") return a;
          if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack ?? ""}`;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(" "),
    );
  };

  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    spies.push(
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        push(...args);
      }),
    );
  }
  const logger = Logger.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const method of ["log", "warn", "error", "debug", "verbose", "fatal"]) {
    if (typeof logger[method] === "function") {
      spies.push(
        jest.spyOn(logger, method).mockImplementation((...args: unknown[]) => {
          push(...args);
          return undefined;
        }),
      );
    }
  }
  for (const stream of [process.stdout, process.stderr]) {
    spies.push(
      jest.spyOn(stream, "write").mockImplementation(((
        chunk: string | Uint8Array,
        ...rest: unknown[]
      ) => {
        output.push(String(chunk));
        const cb = rest.find((x) => typeof x === "function") as (() => void) | undefined;
        cb?.();
        return true;
      }) as unknown as typeof stream.write),
    );
  }
  return {
    output,
    stop: () => {
      for (const spy of spies.reverse()) spy.mockRestore();
    },
  };
}

beforeAll(async () => {
  ctx = await startApp();
});
afterAll(async () => {
  await ctx.close();
});

describe("AC-31 logs contain no secrets, passwords, tokens, cookies or credential headers", () => {
  it("emits nothing sensitive during login, LINE connect/replace, failed login, bad webhook and report generate", async () => {
    const email = uniqueEmail("log-scan");
    const registered = await ctx
      .http()
      .post("/auth/register")
      .set("Origin", ORIGIN)
      .send({ email, password: PASSWORD })
      .expect(201);
    const rawCookie = registered.headers["set-cookie"] as unknown as string[];
    const cookie = rawCookie.find((c) => c.startsWith("aba_session="))?.split(";")[0];
    expect(cookie).toBeDefined();
    const owner: Session = {
      cookie: cookie!,
      csrf: String(registered.body.csrfToken),
      userId: String(registered.body.user.id),
      email,
    };
    await as(ctx, owner).post("/onboarding", { storeName: "ร้านทดสอบบันทึกความลับ" }).expect(201);

    const capture = startCapture();
    try {
      // Sanity check: the capture actually sees Nest Logger and console output.
      new Logger("LogScanSelfTest").warn("capture-self-test-marker");
      console.log("capture-console-self-test-marker");
      const sanity = capture.output.join("\n");
      expect(sanity).toContain("capture-self-test-marker");
      expect(sanity).toContain("capture-console-self-test-marker");
      capture.output.length = 0;

      // Login (captures the issued session cookie and the password in the request body).
      const loginRes = await ctx
        .http()
        .post("/auth/login")
        .set("Origin", ORIGIN)
        .set("Authorization", AUTH_HEADER_1)
        .send({ email, password: PASSWORD })
        .expect(200);
      const loginRawCookie = loginRes.headers["set-cookie"] as unknown as string[];
      const loginCookie = loginRawCookie.find((c) => c.startsWith("aba_session="))?.split(";")[0];
      expect(loginCookie).toBeDefined();
      const loginToken = loginCookie!.slice("aba_session=".length);
      const loginSession: Session = {
        cookie: loginCookie!,
        csrf: String(loginRes.body.csrfToken),
        userId: String(loginRes.body.user.id),
        email,
      };

      // First LINE connect.
      const connected = await as(ctx, loginSession)
        .post("/store/line/credentials", {
          channelSecret: SECRET_1,
          channelAccessToken: TOKEN_1,
          currentPassword: PASSWORD,
        })
        .set("Authorization", AUTH_HEADER_2)
        .expect(201);
      expect(connected.body.status).toBe("PENDING_VERIFICATION");
      const webhookPath = new URL(String(connected.body.webhookUrl)).pathname.replace(/^\/api/, "");

      // Credential replacement (new candidate revision with distinct secret/token).
      const replaced = await as(ctx, loginSession)
        .post("/store/line/credentials", {
          channelSecret: SECRET_2,
          channelAccessToken: TOKEN_2,
          currentPassword: PASSWORD,
        })
        .set("Authorization", AUTH_HEADER_2)
        .expect(201);
      expect(replaced.body.status).toBe("PENDING_VERIFICATION");

      // Failed login with a distinct wrong password.
      await ctx
        .http()
        .post("/auth/login")
        .set("Origin", ORIGIN)
        .set("Authorization", AUTH_HEADER_3)
        .send({ email, password: WRONG_PASSWORD })
        .expect(401);

      // Webhook with an invalid signature (signed with an unrelated wrong secret).
      const raw = Buffer.from(JSON.stringify({ destination: BOT_1, events: [] }));
      await ctx
        .http()
        .post(webhookPath)
        .set("Content-Type", "application/json")
        .set("x-line-signature", signLineBody(raw, `WrongSecret${randomBytes(8).toString("hex")}`))
        .send(raw.toString())
        .expect(401);

      // Report generation.
      await as(ctx, loginSession)
        .post("/store/reports/generate")
        .set("Authorization", AUTH_HEADER_3)
        .expect(201);

      const captured = capture.output.join("\n");
      const sensitive: [string, string][] = [
        ["channel secret 1", SECRET_1],
        ["channel access token 1", TOKEN_1],
        ["channel secret 2", SECRET_2],
        ["channel access token 2", TOKEN_2],
        ["account password", PASSWORD],
        ["wrong password", WRONG_PASSWORD],
        ["session cookie token", loginToken],
        ["session cookie", loginCookie!],
        ["Authorization header 1", AUTH_HEADER_1],
        ["Authorization header 2", AUTH_HEADER_2],
        ["Authorization header 3", AUTH_HEADER_3],
      ];
      for (const [label, value] of sensitive) {
        expect({ label, leaked: captured.includes(value) }).toEqual({ label, leaked: false });
      }
      // Also check the refresh/cookie fragments do not appear as a bearer/basic header value.
      expect(captured).not.toMatch(/Bearer\s+LogScan/i);
    } finally {
      capture.stop();
    }
  });
});
