import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

/**
 * Bounded, non-executing text extraction for knowledge uploads (FR-04.13, SEC-06, NFR-03).
 * - Type by content signature (never by file name or client type): PDF, DOCX (ZIP + word/document.xml), TXT (UTF-8).
 * - PDF via pdf.js text layer (no scripts run); DOCX via mammoth raw text (no macros run).
 * - Rejects unsupported, encrypted, corrupt and image-only (no extractable text) files with a clear code.
 * - Bounds: file size, PDF page count, extracted characters and parsing time.
 * Extracted text is a DRAFT for Owner review and editing before approval; it is never indexed directly.
 */
export const MAX_KNOWLEDGE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 50;
export const MAX_EXTRACTED_CHARS = 200_000;
const PARSE_TIMEOUT_MS = 20_000;

export type KnowledgeMime =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "text/plain";

export type ExtractionError =
  | "UNSUPPORTED_TYPE"
  | "TOO_LARGE"
  | "ENCRYPTED"
  | "CORRUPT"
  | "NO_TEXT"
  | "TOO_MANY_PAGES"
  | "TIMEOUT";

export class KnowledgeExtractionError extends Error {
  constructor(readonly code: ExtractionError) {
    super(code);
  }
}

export interface ExtractionResult {
  mime: KnowledgeMime;
  text: string;
  /** Warnings the Owner sees during review (e.g. PDF text order may be imperfect for Thai). */
  warnings: string[];
  truncated: boolean;
}

export function sniffKnowledgeType(bytes: Buffer): KnowledgeMime | null {
  if (bytes.length >= 5 && bytes.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return bytes.includes(Buffer.from("word/document.xml"))
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : null;
  }
  // Plain text: valid UTF-8 without NUL bytes.
  if (bytes.includes(0)) return null;
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return decoded.includes("�") ? null : "text/plain";
}

/** Removes control characters (keeps newlines/tabs) and normalizes whitespace. */
function clean(text: string): { text: string; hadControls: boolean } {
  // eslint-disable-next-line no-control-regex -- removing control characters is the purpose here
  const controls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
  const hadControls = controls.test(text);
  return {
    hadControls,
    text: text
      .replace(controls, "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .trim(),
  };
}

/** Uncompressed-size bound for DOCX (ZIP) before decompression: rejects zip bombs (NFR-03). */
export const MAX_DOCX_UNCOMPRESSED = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;

/** Reads the ZIP central directory (no decompression) and bounds entry count and total uncompressed size. */
export function checkZipBounds(bytes: Buffer): void {
  // End of central directory record: signature 0x06054b50 within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new KnowledgeExtractionError("CORRUPT");
  const entries = bytes.readUInt16LE(eocd + 10);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  if (entries === 0xffff || cdOffset === 0xffffffff)
    throw new KnowledgeExtractionError("TOO_LARGE"); // ZIP64
  if (entries > MAX_ZIP_ENTRIES) throw new KnowledgeExtractionError("TOO_LARGE");
  let p = cdOffset;
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > bytes.length || bytes.readUInt32LE(p) !== 0x02014b50) {
      throw new KnowledgeExtractionError("CORRUPT");
    }
    const size = bytes.readUInt32LE(p + 24);
    if (size === 0xffffffff) throw new KnowledgeExtractionError("TOO_LARGE");
    total += size;
    if (total > MAX_DOCX_UNCOMPRESSED) throw new KnowledgeExtractionError("TOO_LARGE");
    p += 46 + bytes.readUInt16LE(p + 28) + bytes.readUInt16LE(p + 30) + bytes.readUInt16LE(p + 32);
  }
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new KnowledgeExtractionError("TIMEOUT")), PARSE_TIMEOUT_MS).unref(),
    ),
  ]);
}

export async function extractKnowledgeText(bytes: Buffer): Promise<ExtractionResult> {
  if (bytes.length === 0 || bytes.length > MAX_KNOWLEDGE_BYTES)
    throw new KnowledgeExtractionError("TOO_LARGE");
  const mime = sniffKnowledgeType(bytes);
  if (!mime) throw new KnowledgeExtractionError("UNSUPPORTED_TYPE");
  const warnings: string[] = [];
  let raw: string;

  if (mime === "application/pdf") {
    if (/\/Encrypt\s/.test(bytes.toString("latin1")))
      throw new KnowledgeExtractionError("ENCRYPTED");
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try {
      pdf = await withTimeout(
        getDocumentProxy(new Uint8Array(bytes)) /* unpdf serverless pdf.js: no eval, no scripts */,
      );
    } catch (e) {
      if (e instanceof KnowledgeExtractionError) throw e;
      const name = (e as { name?: string }).name ?? "";
      throw new KnowledgeExtractionError(name === "PasswordException" ? "ENCRYPTED" : "CORRUPT");
    }
    try {
      if (pdf.numPages > MAX_PDF_PAGES) throw new KnowledgeExtractionError("TOO_MANY_PAGES");
      const out = await withTimeout(extractText(pdf, { mergePages: true }));
      raw = out.text;
    } catch (e) {
      if (e instanceof KnowledgeExtractionError) throw e;
      throw new KnowledgeExtractionError("CORRUPT");
    } finally {
      void pdf.cleanup().catch(() => undefined); // release pdf.js page/font resources, also after a timeout
    }
  } else if (mime === "text/plain") {
    raw = bytes.toString("utf8");
  } else {
    checkZipBounds(bytes);
    try {
      raw = (await withTimeout(mammoth.extractRawText({ buffer: bytes }))).value;
    } catch (e) {
      if (e instanceof KnowledgeExtractionError) throw e;
      throw new KnowledgeExtractionError("CORRUPT");
    }
  }

  const cleaned = clean(raw);
  if (cleaned.hadControls) warnings.push("PDF_TEXT_ORDER_MAY_BE_IMPERFECT");
  if (cleaned.text.replace(/\s/g, "").length < 20) throw new KnowledgeExtractionError("NO_TEXT"); // image-only/scanned
  const truncated = cleaned.text.length > MAX_EXTRACTED_CHARS;
  if (truncated) warnings.push("TEXT_TRUNCATED");
  return {
    mime,
    text: truncated ? cleaned.text.slice(0, MAX_EXTRACTED_CHARS) : cleaned.text,
    warnings,
    truncated,
  };
}
