"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Link } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import {
  Badge, EmbeddingBanner, indexBadge, KnowledgeFields, readKnowledgeForm, SearchPanel, statusBadge,
} from "@/components/knowledge-ui";
import { KIND_LABELS, kRequest, type KnowledgeItem, type KnowledgeList } from "@/lib/knowledge";

type Upload = { item: KnowledgeItem; warnings: string[]; truncated: boolean };

function Row({ item, draft }: { item: KnowledgeItem; draft?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={`/dashboard/knowledge/${item.id}`} className="font-medium underline-offset-4 hover:underline">
        {item.title}
      </Link>
      <span className="text-sm text-muted-foreground">
        {KIND_LABELS[item.kind]} · v{item.version}{draft ? " (ฉบับร่างใหม่)" : ""}
      </span>
      <Badge>{statusBadge(item.status)}</Badge>
      <Badge>{indexBadge(item.indexStatus)}</Badge>
    </div>
  );
}

export function KnowledgeManager({
  data, isOwner, csrfToken,
}: { data: KnowledgeList; isOwner: boolean; csrfToken: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const body = readKnowledgeForm(new FormData(formEl));
    if (!body.title || !body.body.trim()) return setError("กรุณากรอกหัวข้อและเนื้อหา");
    setBusy(true);
    setError(null);
    const res = await kRequest<KnowledgeItem>("/store/knowledge", csrfToken, body);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    formEl.reset();
    router.push(`/dashboard/knowledge/${res.data.id}`);
  }

  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const file = new FormData(formEl).get("file");
    if (!(file instanceof File) || file.size === 0) return setError("กรุณาเลือกไฟล์");
    const fd = new FormData();
    fd.append("file", file);
    setBusy(true);
    setError(null);
    const res = await kRequest<Upload>("/store/knowledge/documents", csrfToken, undefined, fd);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    const w = res.data.warnings.filter((x) => /^[A-Z_]+$/.test(x)).join(",");
    const q = new URLSearchParams({ uploaded: "1" });
    if (w) q.set("warnings", w);
    if (res.data.truncated) q.set("truncated", "1");
    router.push(`/dashboard/knowledge/${res.data.item.id}?${q.toString()}`);
  }

  return (
    <div className="flex flex-col gap-8">
      <EmbeddingBanner mode={data.embedding.mode} model={data.embedding.model} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <section aria-labelledby="k-list-h" className="flex flex-col gap-3">
        <h2 id="k-list-h" className="text-lg font-medium">รายการความรู้</h2>
        {data.families.length === 0 ? (
          <p className="text-sm text-muted-foreground">ยังไม่มีความรู้</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.families.map((f) => (
              <li key={f.familyId} className="flex flex-col gap-1 rounded-lg border p-3">
                {f.current && <Row item={f.current} />}
                {f.draft && <Row item={f.draft} draft />}
              </li>
            ))}
          </ul>
        )}
      </section>

      {isOwner && (
        <>
          <section aria-labelledby="k-create-h" className="flex flex-col gap-3">
            <h2 id="k-create-h" className="text-lg font-medium">เพิ่มความรู้</h2>
            <form method="post" onSubmit={create} className="flex max-w-md flex-col gap-3">
              <KnowledgeFields />
              <div><Button type="submit" disabled={busy}>บันทึกเป็นฉบับร่าง</Button></div>
            </form>
          </section>
          <section aria-labelledby="k-upload-h" className="flex flex-col gap-3">
            <h2 id="k-upload-h" className="text-lg font-medium">อัปโหลดเอกสาร</h2>
            <p className="text-sm text-muted-foreground">รองรับ PDF, DOCX, TXT ขนาดไม่เกิน 10 MB</p>
            <form method="post" onSubmit={upload} className="flex max-w-md flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="file" className="text-sm font-medium">ไฟล์เอกสาร</label>
                <input id="file" name="file" type="file" accept=".pdf,.docx,.txt" required />
              </div>
              <div><Button type="submit" disabled={busy}>อัปโหลด</Button></div>
            </form>
          </section>
        </>
      )}

      <SearchPanel csrfToken={csrfToken} />
    </div>
  );
}
