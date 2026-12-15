import { chunkText } from "./chunker.js";

describe("chunkText", () => {
  it("returns nothing for empty or whitespace input", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText(" \n\t \n ")).toEqual([]);
  });

  it("keeps short text as one normalized chunk", () => {
    expect(chunkText("  ส่งฟรี  เมื่อซื้อครบ\r\n\r\n\r\n1,000 บาท  ")).toEqual([
      { ordinal: 0, content: "ส่งฟรี เมื่อซื้อครบ\n\n1,000 บาท" },
    ]);
  });

  it("packs paragraphs up to the limit and keeps contiguous ordinals with bounded overlap", () => {
    const para = (n: number) => `Paragraph ${n} ` + "word ".repeat(40).trim();
    const text = Array.from({ length: 10 }, (_, i) => para(i)).join("\n\n");
    const chunks = chunkText(text, { maxChars: 500, overlapChars: 60 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(500 + 60 + 1);
    expect(chunks[1]!.content.startsWith("word") || chunks[1]!.content.includes("\n")).toBe(true);
  });

  it("splits a long paragraph at whitespace without cutting words", () => {
    const text = Array.from({ length: 300 }, (_, i) => `token${i}`).join(" ");
    const chunks = chunkText(text, { maxChars: 200, overlapChars: 0 });
    const words = chunks.flatMap((c) => c.content.split(/\s+/));
    expect(words).toEqual(text.split(" "));
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(200);
  });

  it("hard-cuts text without spaces (Thai) within the bound", () => {
    const thai = "สินค้าทุกชิ้นรับประกันหนึ่งปี".repeat(30);
    const chunks = chunkText(thai, { maxChars: 120, overlapChars: 0 });
    expect(chunks.map((c) => c.content).join("")).toBe(thai);
    for (const c of chunks) expect(c.content.length).toBeLessThanOrEqual(120);
  });

  it("refuses oversized documents and invalid options", () => {
    expect(() =>
      chunkText("a ".repeat(5000), { maxChars: 100, overlapChars: 0, maxChunks: 3 }),
    ).toThrow("document too large");
    expect(() => chunkText("x", { maxChars: 50 })).toThrow();
    expect(() => chunkText("x", { maxChars: 200, overlapChars: 100 })).toThrow();
    expect(() => chunkText("x", { maxChunks: 0 })).toThrow();
  });
});
