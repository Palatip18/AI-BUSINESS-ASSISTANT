import { describe, expect, it } from "vitest";
import { homeFor, type Session } from "@/lib/session";

const base = { user: { id: "u", email: "a@example.test" }, csrfToken: "t" };

describe("homeFor", () => {
  it("routes by session scope", () => {
    expect(homeFor(null)).toBe("/login");
    expect(homeFor({ ...base, scope: "none" } satisfies Session)).toBe("/onboarding");
    expect(homeFor({ ...base, scope: "store" })).toBe("/dashboard");
    expect(homeFor({ ...base, scope: "platform" })).toBe("/platform");
    expect(homeFor({ ...base, scope: "blocked" })).toBe("/blocked");
  });
});
