import { existsSync, readFileSync } from "node:fs";
import {
  checkZipBounds,
  extractKnowledgeText,
  KnowledgeExtractionError,
  sniffKnowledgeType,
} from "./extract.js";

const DEMO = "../../.internal/demo-data-1.0.0/demo/knowledge/cafe";
const hasDemo = existsSync(DEMO);

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    return e instanceof KnowledgeExtractionError ? e.code : "OTHER";
  }
}

describe("knowledge text extraction", () => {
  it("accepts UTF-8 Thai text and rejects binary or unknown content", async () => {
    const r = await extractKnowledgeText(
      Buffer.from("นโยบายการคืนสินค้า: เปลี่ยนสินค้าได้ภายใน 7 วันหลังได้รับของ", "utf8"),
    );
    expect(r).toMatchObject({ mime: "text/plain", truncated: false, warnings: [] });
    expect(await code(extractKnowledgeText(Buffer.from([0x4d, 0x5a, 0, 0, 1, 2])))).toBe(
      "UNSUPPORTED_TYPE",
    );
    expect(sniffKnowledgeType(Buffer.from("PK\u0003\u0004notdocx"))).toBeNull();
  });

  it("rejects empty, oversized, too-short (image-only) and corrupt files", async () => {
    expect(await code(extractKnowledgeText(Buffer.alloc(0)))).toBe("TOO_LARGE");
    expect(await code(extractKnowledgeText(Buffer.alloc(11 * 1024 * 1024, 0x41)))).toBe(
      "TOO_LARGE",
    );
    expect(await code(extractKnowledgeText(Buffer.from("สั้น")))).toBe("NO_TEXT");
    expect(await code(extractKnowledgeText(Buffer.from("%PDF-1.7\nthis is not a real pdf")))).toBe(
      "CORRUPT",
    );
    expect(
      await code(
        extractKnowledgeText(Buffer.from("%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj")),
      ),
    ).toBe("ENCRYPTED");
  });

  (hasDemo ? it : it.skip)(
    "extracts Thai text from R2D2's demo TXT, DOCX and PDF (PDF flagged for review)",
    async () => {
      const txt = await extractKnowledgeText(readFileSync(`${DEMO}/01-store-and-shipping.txt`));
      const docx = await extractKnowledgeText(readFileSync(`${DEMO}/02-payment-and-service.docx`));
      const pdf = await extractKnowledgeText(readFileSync(`${DEMO}/03-help.pdf`));
      expect(txt.text).toContain("แก้วแรก");
      expect(docx.mime).toBe(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      expect(docx.text).toContain("แก้วแรก");
      expect(pdf.mime).toBe("application/pdf");
      expect([...pdf.text].some((ch) => ch.charCodeAt(0) < 9)).toBe(false);
      expect(pdf.warnings).toContain("PDF_TEXT_ORDER_MAY_BE_IMPERFECT");
    },
  );

  it("rejects DOCX whose declared uncompressed size is a zip bomb, before decompressing", () => {
    // One central-directory entry declaring 60 MB uncompressed, followed by an EOCD record.
    const name = Buffer.from("word/document.xml");
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt32LE(60 * 1024 * 1024, 24);
    cd.writeUInt16LE(name.length, 28);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(4, 16);
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), cd, name, eocd]);
    expect(() => checkZipBounds(zip)).toThrow("TOO_LARGE");
  });
});
