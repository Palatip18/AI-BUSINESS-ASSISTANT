"use client";

import { useState } from "react";
import { Field, selectClass, textareaClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import {
  INDEX_LABELS, KIND_LABELS, kRequest, label, STATUS_LABELS, toIsoOrNull,
  type KnowledgeKind, type SearchResult,
} from "@/lib/knowledge";

export function Badge({ children, testId }: { children: string; testId?: string }) {
  return (
    <span data-testid={testId} className="rounded-md border px-2 py-0.5 text-xs">
      {children}
    </span>
  );
}
export const statusBadge = (s: string) => label(STATUS_LABELS, s);
export const indexBadge = (s: string) => label(INDEX_LABELS, s);

export function EmbeddingBanner({ mode, model }: { mode: string; model: string }) {
  if (mode !== "MOCK") return null;
  return (
    <p
      data-testid="mock-embedding-banner"
      className="rounded-md border border-destructive p-2 text-sm font-medium"
    >
      โหมดทดสอบ (MOCK embedding: {model}) — ผลการค้นหาไม่ใช่การค้นหาเชิงความหมายจริง
    </p>
  );
}

export type KnowledgeFormValues = {
  kind: KnowledgeKind; title: string; body: string; effectiveFrom: string | null; effectiveTo: string | null;
};

export function KnowledgeFields({ initial }: { initial?: Partial<KnowledgeFormValues> }) {
  const toLocal = (iso?: string | null) => (iso ? iso.slice(0, 10) : "");
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="kind" className="text-sm font-medium">ประเภท</label>
        <select id="kind" name="kind" defaultValue={initial?.kind ?? "FAQ"} className={selectClass}>
          {Object.entries(KIND_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
      <Field id="title" label="หัวข้อ" required maxLength={200} defaultValue={initial?.title ?? ""} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="body" className="text-sm font-medium">เนื้อหา</label>
        <textarea id="body" name="body" required maxLength={200000} rows={8}
          defaultValue={initial?.body ?? ""} className={textareaClass} />
      </div>
      <Field id="effectiveFrom" label="เริ่มใช้งาน (ไม่บังคับ)" type="date" defaultValue={toLocal(initial?.effectiveFrom)} />
      <Field id="effectiveTo" label="สิ้นสุด (ไม่บังคับ)" type="date" defaultValue={toLocal(initial?.effectiveTo)} />
    </>
  );
}

export function readKnowledgeForm(fd: FormData) {
  return {
    kind: String(fd.get("kind") ?? "OTHER"),
    title: String(fd.get("title") ?? "").trim(),
    body: String(fd.get("body") ?? ""),
    effectiveFrom: toIsoOrNull(String(fd.get("effectiveFrom") ?? "")),
    effectiveTo: toIsoOrNull(String(fd.get("effectiveTo") ?? "")),
  };
}

export function SearchPanel({ csrfToken }: { csrfToken: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);

  async function run(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const query = String(new FormData(e.currentTarget).get("query") ?? "").trim();
    if (!query) return setError("กรุณากรอกคำค้นหา");
    setBusy(true);
    setError(null);
    const res = await kRequest<SearchResult>("/store/knowledge/search", csrfToken, { query, topK: 5 });
    setBusy(false);
    if (!res.ok) {
      setResult(null);
      return setError(res.message);
    }
    setResult(res.data);
  }

  return (
    <section aria-labelledby="k-search-h" className="flex flex-col gap-3">
      <h2 id="k-search-h" className="text-lg font-medium">ทดสอบค้นหาความรู้</h2>
      <form method="post" onSubmit={run} className="flex max-w-md flex-col gap-3">
        <Field id="query" label="คำค้นหา" required maxLength={1000} />
        <div>
          <Button type="submit" disabled={busy}>ค้นหา</Button>
        </div>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {result?.outcome === "NO_MATCH" && <p data-testid="search-no-match">ไม่พบความรู้ที่เกี่ยวข้อง</p>}
      {result?.outcome === "FOUND" && (
        <ul data-testid="search-results" className="flex flex-col gap-2">
          {result.chunks.map((c) => (
            <li key={c.chunkId} className="rounded-lg border p-3 text-sm">
              <p className="font-medium">{c.title} (เวอร์ชัน {c.version})</p>
              <p className="text-muted-foreground">ความคล้าย {c.similarity.toFixed(3)}</p>
              <p className="whitespace-pre-wrap break-words">{c.content}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
