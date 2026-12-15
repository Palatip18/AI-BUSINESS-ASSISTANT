"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field, textareaClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { buildVariants, type Product, type VariantRow } from "@/lib/catalog";

const emptyRow = (): VariantRow => ({ sku: "", label: "", options: "", price: "", stock: "0" });

export function ProductForm({
  categories,
  csrfToken,
}: {
  categories: string[];
  csrfToken: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<VariantRow[]>([emptyRow()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function setRow(i: number, patch: Partial<VariantRow>) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "").trim();
    if (!name) return setError("กรุณากรอกชื่อสินค้า");
    const built = buildVariants(rows);
    if (!built.ok) return setError(built.error);
    setBusy(true);
    setError(null);
    const res = await postJson<Product>(
      "/catalog/products",
      {
        name,
        category: String(f.get("category") ?? "").trim() || null,
        description: String(f.get("description") ?? "").trim() || null,
        salesUnit: String(f.get("salesUnit") ?? "").trim() || "ชิ้น",
        variants: built.variants,
      },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) {
      return setError(res.status === 409 ? "SKU นี้มีอยู่แล้วในร้าน กรุณาใช้ SKU อื่น" : res.message);
    }
    router.push(`/dashboard/products/${res.data.id}`);
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-6">
      <ErrorText message={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="name" label="ชื่อสินค้า" required maxLength={200} />
        <Field id="salesUnit" label="หน่วยขาย" defaultValue="ชิ้น" maxLength={30} />
        <Field id="category" label="หมวดหมู่" list="category-list" maxLength={100} />
        <datalist id="category-list">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor="description" className="text-sm font-medium">
            รายละเอียด
          </label>
          <textarea
            id="description"
            name="description"
            maxLength={2000}
            className={textareaClass}
          />
        </div>
      </div>

      <section aria-labelledby="variants-h" className="flex flex-col gap-3">
        <h2 id="variants-h" className="text-lg font-medium">
          ตัวเลือกสินค้า (SKU)
        </h2>
        <p className="text-sm text-muted-foreground">
          สินค้าไม่มีตัวเลือกใช้ SKU เดียว หากมีหลายแบบ (เช่น สี/ไซซ์) ให้เพิ่มหลายแถว และกรอกตัวเลือกในรูปแบบ ชื่อ=ค่า
          คั่นด้วยจุลภาค เช่น สี=แดง, ไซซ์=M
        </p>
        {rows.map((r, i) => {
          const n = i + 1;
          return (
            <fieldset key={i} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-5">
              <legend className="px-1 text-sm font-medium">ตัวเลือกที่ {n}</legend>
              <Field
                id={`sku-${i}`}
                label={`SKU (ตัวเลือกที่ ${n})`}
                value={r.sku}
                onChange={(e) => setRow(i, { sku: e.target.value })}
                maxLength={64}
                required
              />
              <Field
                id={`label-${i}`}
                label={`ชื่อตัวเลือก (ตัวเลือกที่ ${n})`}
                value={r.label}
                onChange={(e) => setRow(i, { label: e.target.value })}
                maxLength={100}
              />
              <Field
                id={`options-${i}`}
                label={`ตัวเลือก ชื่อ=ค่า (ตัวเลือกที่ ${n})`}
                placeholder="สี=แดง, ไซซ์=M"
                value={r.options}
                onChange={(e) => setRow(i, { options: e.target.value })}
              />
              <Field
                id={`price-${i}`}
                label={`ราคา บาท (ตัวเลือกที่ ${n})`}
                inputMode="decimal"
                value={r.price}
                onChange={(e) => setRow(i, { price: e.target.value })}
                required
              />
              <Field
                id={`stock-${i}`}
                label={`สต็อกเริ่มต้น (ตัวเลือกที่ ${n})`}
                inputMode="numeric"
                value={r.stock}
                onChange={(e) => setRow(i, { stock: e.target.value })}
              />
              {rows.length > 1 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="sm:col-span-5 sm:w-fit"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  ลบตัวเลือกที่ {n}
                </Button>
              )}
            </fieldset>
          );
        })}
        <Button
          type="button"
          variant="outline"
          className="w-fit"
          disabled={rows.length >= 50}
          onClick={() => setRows((rs) => [...rs, emptyRow()])}
        >
          เพิ่มตัวเลือก
        </Button>
      </section>

      <Button type="submit" disabled={busy} className="w-fit">
        บันทึกสินค้า
      </Button>
    </form>
  );
}
