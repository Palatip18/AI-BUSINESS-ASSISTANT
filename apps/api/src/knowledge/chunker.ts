/**
 * Splits approved knowledge text into bounded chunks for embedding (NFR-03: bounded chunk size and count).
 * Paragraphs are packed greedily; long paragraphs are split at whitespace, or hard-cut for scripts without
 * spaces (e.g. Thai). Each chunk after the first repeats a short overlap from the previous chunk.
 */
export interface Chunk {
  ordinal: number;
  content: string;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
  maxChunks?: number;
}

function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Splits one piece into parts of at most `max` characters, preferring whitespace boundaries. */
function splitLong(piece: string, max: number): string[] {
  const parts: string[] = [];
  let rest = piece;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max; // no usable whitespace (e.g. Thai): hard cut
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function overlapFrom(previous: string, overlap: number): string {
  if (overlap === 0 || previous.length <= overlap) return overlap === 0 ? "" : previous;
  const tail = previous.slice(-overlap);
  const space = tail.indexOf(" ");
  return space > 0 && space < tail.length - 1 ? tail.slice(space + 1) : tail;
}

export function chunkText(text: string, opts: ChunkOptions = {}): Chunk[] {
  const maxChars = opts.maxChars ?? 1200;
  const overlapChars = opts.overlapChars ?? 150;
  const maxChunks = opts.maxChunks ?? 200;
  if (!Number.isInteger(maxChars) || maxChars < 100) throw new Error("invalid maxChars");
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars / 2) {
    throw new Error("invalid overlapChars");
  }
  if (!Number.isInteger(maxChunks) || maxChunks < 1) throw new Error("invalid maxChunks");

  const clean = normalize(text);
  if (!clean) return [];

  const pieces = clean.split(/\n\n/).flatMap((p) => splitLong(p, maxChars));
  const bodies: string[] = [];
  let current = "";
  for (const p of pieces) {
    if (!current) current = p;
    else if (current.length + 2 + p.length <= maxChars) current = `${current}\n\n${p}`;
    else {
      bodies.push(current);
      current = p;
    }
    if (bodies.length > maxChunks) throw new Error("document too large");
  }
  if (current) bodies.push(current);
  if (bodies.length > maxChunks) throw new Error("document too large");

  return bodies.map((body, i) => {
    const prefix = i === 0 ? "" : overlapFrom(bodies[i - 1]!, overlapChars);
    return { ordinal: i, content: prefix ? `${prefix}\n${body}` : body };
  });
}
