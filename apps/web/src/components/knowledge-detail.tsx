"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Link } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import {
  Badge, EmbeddingBanner, indexBadge, KnowledgeFields, readKnowledgeForm, statusBadge,
} from "@/components/knowledge-ui";
import {
  indexFailureText, KIND_LABELS, kRequest, label, WARNING_LABELS, type IndexResult, type KnowledgeDetail,
} from "@/lib/knowledge";
import { formatDate } from "@/lib/format";

export function KnowledgeDetailView({
  detail, isOwner, csrfToken, warnings, truncated, uploaded,
}: {
  detail: KnowledgeDetail; isOwner: boolean; csrfToken: string;
  warnings: string[]; truncated: boolean; uploaded: boolean;
}) {
  const router = useRouter();
  const { item } = detail;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function act<T>(path: string, body: unknown, done: (d: T) => string | null, then?: (d: T) => void) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await kRequest<T>(path, csrfToken, body);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    const msg = done(res.data);
    if (msg) setNotice(msg);
    if (then) then(res.data);
    else router.refresh();
  }

  function indexMsg(r: IndexResult): string {
    return r.indexStatus === "FAILED"
      ? `ทำดัชนีไม่สำเร็จ: ${indexFailureText(r.reason)}`
      : `ทำดัชนีเสร็จแล้ว (${indexBadge(r.indexStatus)})`;
  }

  function edit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = readKnowledgeForm(new FormData(e.currentTarget));
    if (!body.title || !body.body.trim()) return setError("กรุณากรอกหัวข้อและเนื้อหา");
    void act<{ id: string }>(`/store/knowledge/${item.id}/edit`, body, () => "บันทึกแล้ว", (d) => {
      if (d.id !== item.id) router.push(`/dashboard/knowledge/${d.id}`);
      else router.refresh();
    });
  }

  const canApprove = isOwner && item.status === "DRAFT";
  const canReindex = isOwner && item.indexStatus === "FAILED";
  const canArchive = isOwner && item.status !== "ARCHIVED";
  const canEdit = isOwner && item.status !== "ARCHIVED";

  return (
    <div className="flex flex-col gap-8">
      <EmbeddingBanner mode={detail.embedding.mode} model={detail.embedding.model} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}

      {uploaded && (
        <section aria-label="ผลการอัปโหลด" className="rounded-lg border p-3 text-sm">
          <p>อัปโหลดแล้ว ระบบดึงข้อความจากเอกสารเป็นฉบับร่าง กรุณาตรวจสอบและแก้ไขข้อความก่อนอนุมัติ</p>
          {truncated && <p data-testid="upload-truncated">ข้อความยาวเกินและถูกตัดทอน</p>}
          {warnings.length > 0 && (
            <ul data-testid="upload-warnings" className="list-disc pl-6">
              {warnings.map((w) => (
                <li key={w}>{label(WARNING_LABELS, w)} — กรุณาตรวจสอบและแก้ไขข้อความก่อนอนุมัติ</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="kd-h" className="flex flex-col gap-2">
        <h2 id="kd-h" className="text-lg font-medium">{item.title}</h2>
        <p className="text-sm text-muted-foreground">
          {KIND_LABELS[item.kind]} · เวอร์ชัน {item.version}
          {item.document ? ` · ไฟล์ ${item.document.filename}` : ""}
        </p>
        <div className="flex gap-2">
          <Badge testId="status-badge">{statusBadge(item.status)}</Badge>
          <Badge testId="index-badge">{indexBadge(item.indexStatus)}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">ชิ้นส่วนที่เผยแพร่ในดัชนี: {detail.publishedChunks}</p>
        {item.effectiveFrom && <p className="text-sm">เริ่มใช้งาน: {formatDate(item.effectiveFrom)}</p>}
        {item.effectiveTo && <p className="text-sm">สิ้นสุด: {formatDate(item.effectiveTo)}</p>}
        <pre data-testid="knowledge-body" className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">
          {item.body}
        </pre>
      </section>

      {(canApprove || canReindex || canArchive) && (
        <section aria-label="การดำเนินการ" className="flex flex-wrap gap-2">
          {canApprove && (
            <Button type="button" disabled={busy}
              onClick={() => act<{ index: IndexResult }>(`/store/knowledge/${item.id}/approve`, {},
                (d) => `อนุมัติแล้ว — ${indexMsg(d.index)}`)}>
              อนุมัติ
            </Button>
          )}
          {canReindex && (
            <Button type="button" variant="outline" disabled={busy}
              onClick={() => act<IndexResult>(`/store/knowledge/${item.id}/reindex`, {}, indexMsg)}>
              ทำดัชนีใหม่
            </Button>
          )}
          {canArchive && (
            <Button type="button" variant="destructive" disabled={busy}
              onClick={() => {
                if (!window.confirm("เก็บความรู้นี้ถาวรใช่หรือไม่")) return;
                void act(`/store/knowledge/${item.id}/archive`, {}, () => "เก็บถาวรแล้ว");
              }}>
              เก็บถาวร
            </Button>
          )}
        </section>
      )}

      {canEdit && (
        <section aria-labelledby="kd-edit-h" className="flex flex-col gap-3">
          <h2 id="kd-edit-h" className="text-lg font-medium">แก้ไข</h2>
          {item.status === "APPROVED" && (
            <p className="text-sm text-muted-foreground">การแก้ไขความรู้ที่อนุมัติแล้วจะสร้างเป็นฉบับร่างใหม่</p>
          )}
          <form method="post" onSubmit={edit} className="flex max-w-md flex-col gap-3" key={item.id + item.title}>
            <KnowledgeFields initial={item} />
            <div><Button type="submit" disabled={busy}>บันทึกการแก้ไข</Button></div>
          </form>
        </section>
      )}

      <section aria-labelledby="kd-ver-h" className="flex flex-col gap-2">
        <h2 id="kd-ver-h" className="text-lg font-medium">ประวัติเวอร์ชัน</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {detail.versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-2">
              <Link href={`/dashboard/knowledge/${v.id}`} className="underline-offset-4 hover:underline">
                v{v.version}
              </Link>
              <Badge>{statusBadge(v.status)}</Badge>
              <Badge>{indexBadge(v.indexStatus)}</Badge>
              {v.isCurrent && <span>(ใช้งานอยู่)</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
