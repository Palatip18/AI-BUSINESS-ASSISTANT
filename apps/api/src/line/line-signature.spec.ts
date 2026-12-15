import { signLineBody, verifyLineSignature } from "./line-signature.js";

describe("verifyLineSignature", () => {
  const channelSecret = "test-channel-secret";
  const rawBody = Buffer.from(
    JSON.stringify({
      destination: "U0123456789abcdef0123456789abcdef",
      events: [{ type: "message", message: { type: "text", text: "hello" } }],
    }),
    "utf8",
  );

  it("returns true for a valid signature", () => {
    const signature = signLineBody(rawBody, channelSecret);

    expect(verifyLineSignature(rawBody, channelSecret, signature)).toBe(true);
  });

  it("returns false when a single body byte changes", () => {
    const signature = signLineBody(rawBody, channelSecret);
    const changedBody = Buffer.from(rawBody);
    changedBody[0] = (changedBody[0] ?? 0) ^ 0xff;

    expect(verifyLineSignature(changedBody, channelSecret, signature)).toBe(false);
  });

  it("returns false when the secret is wrong", () => {
    const signature = signLineBody(rawBody, channelSecret);

    expect(verifyLineSignature(rawBody, "wrong-channel-secret", signature)).toBe(false);
  });

  it("returns false when the signature is missing or empty", () => {
    expect(verifyLineSignature(rawBody, channelSecret, undefined)).toBe(false);
    expect(verifyLineSignature(rawBody, channelSecret, "")).toBe(false);
  });

  it("returns false for malformed base64", () => {
    expect(verifyLineSignature(rawBody, channelSecret, "not base64!")).toBe(false);
    expect(verifyLineSignature(rawBody, channelSecret, "@@@@")).toBe(false);
  });

  it("returns false for a truncated signature", () => {
    const signature = signLineBody(rawBody, channelSecret);
    const truncated = signature.slice(0, 16);

    expect(verifyLineSignature(rawBody, channelSecret, truncated)).toBe(false);
  });

  it("returns false when the channel secret is empty", () => {
    const signature = signLineBody(rawBody, "");

    expect(verifyLineSignature(rawBody, "", signature)).toBe(false);
  });

  it("verifies multibyte UTF-8 bodies using the raw bytes", () => {
    const thaiBody = Buffer.from(
      JSON.stringify({
        events: [{ message: { type: "text", text: "สวัสดีชาวโลก" } }],
      }),
      "utf8",
    );
    const signature = signLineBody(thaiBody, channelSecret);

    expect(verifyLineSignature(thaiBody, channelSecret, signature)).toBe(true);
  });

  it("returns false when JSON is reformatted with the same content", () => {
    const compactBody = Buffer.from(JSON.stringify({ destination: "U123", events: [] }), "utf8");
    const reformattedBody = Buffer.from(
      JSON.stringify(JSON.parse(compactBody.toString("utf8")), null, 2),
      "utf8",
    );
    const signature = signLineBody(compactBody, channelSecret);

    expect(reformattedBody.equals(compactBody)).toBe(false);
    expect(verifyLineSignature(reformattedBody, channelSecret, signature)).toBe(false);
  });
});

describe("signLineBody", () => {
  it("returns the base64 HMAC-SHA256 of the raw body", () => {
    const body = Buffer.from('{"hello":"world"}', "utf8");
    const signature = signLineBody(body, "secret");

    expect(signature).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  });
});
