import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalObjectStorage, sniffEvidenceType } from "./object-storage.js";

const M = "00000000-0000-4000-8000-000000000001";
const O = "00000000-0000-4000-8000-000000000002";

describe("LocalObjectStorage", () => {
  it("stores and reads objects under validated keys only, never overwriting", async () => {
    const storage = new LocalObjectStorage(await mkdtemp(join(tmpdir(), "aba-store-")));
    await storage.put(`${M}/evidence/${O}`, Buffer.from("x"));
    expect((await storage.get(`${M}/evidence/${O}`)).toString()).toBe("x");
    await expect(storage.put(`${M}/evidence/${O}`, Buffer.from("y"))).rejects.toThrow();
    await expect(storage.get(`../${M}/evidence/${O}`)).rejects.toThrow("invalid object key");
    await expect(storage.get(`${M}/evidence/..%2f`)).rejects.toThrow("invalid object key");
  });
});

describe("sniffEvidenceType", () => {
  it("identifies allowed types by signature and rejects everything else", () => {
    expect(
      sniffEvidenceType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])),
    ).toBe("image/png");
    expect(sniffEvidenceType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffEvidenceType(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffEvidenceType(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(sniffEvidenceType(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffEvidenceType(Buffer.from("MZ\x90\x00"))).toBeNull();
  });
});
