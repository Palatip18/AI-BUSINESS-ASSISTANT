import { createHash, randomUUID } from "node:crypto";

/**
 * Embedding provider port (FR-04.09/10). Each provider has a fixed model and dimension; vectors from different
 * models are never mixed (retrieval filters by both). Usage is what the provider reports, never estimated.
 */
export interface EmbeddingResult {
  vectors: number[][];
  /** Provider-reported billable units (tokens). */
  usageTokens: number;
  providerCallId: string | null;
}

export interface EmbeddingProvider {
  /** "MOCK" results are labelled as such everywhere; never presented as live. */
  readonly mode: "MOCK" | "LIVE";
  /** Rate-card provider key (service_rates.provider). */
  readonly provider: string;
  readonly model: string;
  readonly dimensions: number;
  embed(inputs: string[], signal?: AbortSignal): Promise<EmbeddingResult>;
}

export const EMBEDDING_PROVIDER = Symbol("EMBEDDING_PROVIDER");

/** Upper bound on tokens for any BPE tokenizer: never more tokens than UTF-8 bytes (used for reservations). */
export function maxTokensFor(inputs: string[]): number {
  return inputs.reduce((s, t) => s + Buffer.byteLength(t, "utf8"), 0);
}

/** Raised when the provider certainly did not process (and did not bill) the request. */
export class EmbeddingRejectedError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Raised when the outcome is unknown (timeout, network loss after sending): billing must be reconciled. */
export class EmbeddingIndeterminateError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * Deterministic MOCK embeddings for development and tests (no network, no cost): hashed character bigrams and
 * trigrams, L2-normalized. Similar Thai/English text gets similar vectors, so retrieval can be tested end to end.
 * It is not a semantic model and is never used in production (env validation enforces AI_PROVIDER=live).
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly mode = "MOCK" as const;
  readonly provider = "mock";
  readonly model = "mock-hash-embedding-v1";
  readonly dimensions = 256;
  calls = 0;
  /** Test hook: make the next call fail as rejected or indeterminate. */
  failNext: "REJECTED" | "INDETERMINATE" | null = null;

  embed(inputs: string[]): Promise<EmbeddingResult> {
    this.calls += 1;
    const fail = this.failNext;
    this.failNext = null;
    if (fail === "REJECTED") return Promise.reject(new EmbeddingRejectedError("MOCK_REJECTED"));
    if (fail === "INDETERMINATE")
      return Promise.reject(new EmbeddingIndeterminateError("MOCK_TIMEOUT"));
    const vectors = inputs.map((text) => this.vector(text));
    // MOCK usage: one unit per Unicode code point (labelled MOCK; not provider-reported tokens).
    const usageTokens = inputs.reduce((s, t) => s + [...t].length, 0);
    return Promise.resolve({ vectors, usageTokens, providerCallId: `mock-${randomUUID()}` });
  }

  private vector(text: string): number[] {
    const v = new Array<number>(this.dimensions).fill(0);
    const chars = [...text.toLowerCase().replace(/\s+/g, " ")];
    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i + n <= chars.length; i++) {
        const h = createHash("sha256")
          .update(chars.slice(i, i + n).join(""))
          .digest();
        const idx = h.readUInt16BE(0) % this.dimensions;
        v[idx]! += h[2]! & 1 ? 1 : -1;
      }
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }
}

/**
 * LIVE OpenAI embeddings (text-embedding-3-small, 1536 dimensions). Requires OPENAI_API_KEY (backend secret).
 * Not exercised in this environment: no key has been provided, so no live call has been made or tested.
 */
export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  readonly mode = "LIVE" as const;
  readonly provider = "openai";
  readonly model = "text-embedding-3-small";
  readonly dimensions = 1536;

  constructor(private readonly apiKey: string) {}

  async embed(inputs: string[], signal?: AbortSignal): Promise<EmbeddingResult> {
    let res: Response;
    try {
      res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, input: inputs, dimensions: this.dimensions }),
        signal: signal ?? AbortSignal.timeout(20_000),
      });
    } catch {
      // The request may have reached the provider: outcome unknown.
      throw new EmbeddingIndeterminateError("NETWORK_OR_TIMEOUT");
    }
    if (res.status >= 400 && res.status < 500)
      throw new EmbeddingRejectedError(`HTTP_${res.status}`);
    if (!res.ok) throw new EmbeddingIndeterminateError(`HTTP_${res.status}`);
    const body = (await res.json()) as {
      data?: { index: number; embedding: number[] }[];
      usage?: { prompt_tokens?: number };
    };
    const data = body.data ?? [];
    if (data.length !== inputs.length || typeof body.usage?.prompt_tokens !== "number") {
      throw new EmbeddingIndeterminateError("MALFORMED_RESPONSE");
    }
    const vectors = [...data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    if (vectors.some((v) => v.length !== this.dimensions || v.some((x) => !Number.isFinite(x)))) {
      throw new EmbeddingIndeterminateError("MALFORMED_RESPONSE");
    }
    return {
      vectors,
      usageTokens: body.usage.prompt_tokens,
      providerCallId: res.headers.get("x-request-id"),
    };
  }
}

/** pgvector literal from a finite vector. */
export function toVectorLiteral(v: number[]): string {
  if (v.some((x) => !Number.isFinite(x))) throw new Error("non-finite vector");
  return `[${v.join(",")}]`;
}
