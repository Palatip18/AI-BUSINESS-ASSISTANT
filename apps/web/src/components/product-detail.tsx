"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field, selectClass, textareaClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/api";
import {
  buildVariants,
  formatOptions,
  MOVEMENT_LABELS,
  type Movement,
  type Product,
  type Variant,
} from "@/lib/catalog";
import { bahtToSatang, formatDate, satangToBaht } from "@/lib/format";

type Props = {
  product: Product;
  movements: Record<string, Movement[]>;
  csrfToken: string;
};

function useAction(csrfToken: string) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(
    method: "POST" | "PATCH",
    path: string,
    body: unknown,
    done: string,
    conflict?: string,
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendJson(method, path, body, csrfToken);
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 409 && conflict ? conflict : res.message);
      return false;
    }
    setNotice(done);
    router.refresh();
    return true;
  }
  return { run, error, notice, busy, setError };
}

export function ProductDetail({ product: p, movements, csrfToken }: Props) {
  const a = useAction(csrfToken);
  const archived = p.status === "ARCHIVED";

  async function saveProduct(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "").trim();
    if (!name) return a.setError("กรุณากรอกชื่อสินค้า");
    await a.run(
      "PATCH",
      `/catalog/products/${p.id}`,
      {
        name,
        category: String(f.get("category") ?? "").trim() || null,
        description: String(f.get("description") ?? "").trim() || null,
        salesUnit: String(f.get("salesUnit") ?? "").trim() || "ชิ้น",
      },
      "บันทึกข้อมูลสินค้าแล้ว",
    );
  }

  async function toggleArchive() {
    const verb = archived ? "unarchive" : "archive";
    const msg = archived ? "ใช้งานสินค้านี้อีกครั้งใช่หรือไม่" : "เก็บสินค้านี้ถาวรใช่หรือไม่";
    if (!window.confirm(msg)) return;
    await a.run(
      "POST",
      `/catalog/products/${p.id}/${verb}`,
      undefined,
      archived ? "นำกลับมาใช้งานแล้ว" : "เก็บสินค้าแล้ว",
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div role="status" className="text-sm text-green-700 dark:text-green-400">
        {a.notice}
      </div>
      <ErrorText message={a.error} />
      {archived && <p className="rounded-lg border p-3 text-sm">สินค้านี้ถูกเก็บถาวรแล้ว</p>}

      <section aria-labelledby="info-h" className="flex flex-col gap-3">
        <h2 id="info-h" className="text-lg font-medium">
          ข้อมูลสินค้า
        </h2>
        <form method="post" onSubmit={saveProduct} className="grid gap-4 sm:grid-cols-2">
          <Field id="name" label="ชื่อสินค้า" defaultValue={p.name} required maxLength={200} />
          <Field id="salesUnit" label="หน่วยขาย" defaultValue={p.salesUnit} maxLength={30} />
          <Field id="category" label="หมวดหมู่" defaultValue={p.category ?? ""} maxLength={100} />
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="description" className="text-sm font-medium">
              รายละเอียด
            </label>
            <textarea
              id="description"
              name="description"
              defaultValue={p.description ?? ""}
              maxLength={2000}
              className={textareaClass}
            />
          </div>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <Button type="submit" disabled={a.busy}>
              บันทึกข้อมูลสินค้า
            </Button>
            <Button type="button" variant="outline" disabled={a.busy} onClick={toggleArchive}>
              {archived ? "ยกเลิกการเก็บถาวร" : "เก็บสินค้าถาวร"}
            </Button>
          </div>
        </form>
      </section>

      <section aria-labelledby="var-h" className="flex flex-col gap-3">
        <h2 id="var-h" className="text-lg font-medium">
          ตัวเลือกสินค้าและสต็อก
        </h2>
        <p className="text-sm text-muted-foreground">การเปลี่ยนราคาไม่มีผลกับราคาของออเดอร์ที่ยืนยันแล้ว</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">ตัวเลือกสินค้า</caption>
            <thead>
              <tr className="border-b">
                {[
                  "SKU",
                  "ตัวเลือก",
                  "ราคา (บาท)",
                  "พร้อมขาย",
                  "จอง",
                  "ยังไม่ขาย",
                  "ขายแล้ว",
                  "สถานะ",
                ].map((h) => (
                  <th key={h} scope="col" className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.variants.map((v) => (
                <tr key={v.id} className="border-b">
                  <td className="p-2">{v.sku}</td>
                  <td className="p-2">{formatOptions(v.options) || v.label}</td>
                  <td className="p-2">{satangToBaht(v.priceMinor)}</td>
                  <td className="p-2">{v.stock.available}</td>
                  <td className="p-2">{v.stock.reserved}</td>
                  <td className="p-2">{v.stock.unsold}</td>
                  <td className="p-2">{v.stock.sold ?? 0}</td>
                  <td className="p-2">{v.status === "ACTIVE" ? "ใช้งานอยู่" : "เก็บถาวร"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {p.variants.map((v) => (
          <VariantPanel
            key={v.id}
            variant={v}
            movements={movements[v.id] ?? []}
            csrfToken={csrfToken}
          />
        ))}
      </section>

      <AddVariant productId={p.id} csrfToken={csrfToken} />
    </div>
  );
}

function VariantPanel({
  variant: v,
  movements,
  csrfToken,
}: {
  variant: Variant;
  movements: Movement[];
  csrfToken: string;
}) {
  const a = useAction(csrfToken);
  const [kind, setKind] = useState<"RECEIPT" | "ADJUSTMENT">("RECEIPT");

  async function savePrice(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const priceMinor = bahtToSatang(String(f.get("price") ?? ""));
    if (priceMinor === null) return a.setError("ราคาไม่ถูกต้อง");
    await a.run(
      "PATCH",
      `/catalog/variants/${v.id}`,
      { label: String(f.get("label") ?? "").trim() || v.sku, priceMinor },
      "บันทึกตัวเลือกแล้ว",
    );
  }

  async function submitStock(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const raw = String(new FormData(form).get("quantity") ?? "").trim();
    const quantity = Number(raw);
    if (!/^-?\d{1,9}$/.test(raw) || quantity === 0 || (kind === "RECEIPT" && quantity < 0)) {
      return a.setError(
        kind === "RECEIPT" ? "จำนวนรับเข้าต้องเป็นจำนวนเต็มบวก" : "จำนวนต้องเป็นจำนวนเต็มที่ไม่ใช่ 0",
      );
    }
    const ok = await a.run(
      "POST",
      `/catalog/variants/${v.id}/stock`,
      { kind, quantity, requestKey: crypto.randomUUID() },
      "บันทึกสต็อกแล้ว",
      "ปรับสต็อกไม่ได้ เพราะยอดพร้อมขายจะติดลบ",
    );
    if (ok) form.reset();
  }

  async function toggleVariant() {
    await a.run(
      "PATCH",
      `/catalog/variants/${v.id}`,
      { status: v.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" },
      "อัปเดตสถานะแล้ว",
    );
  }

  return (
    <section aria-label={`จัดการ ${v.sku}`} className="flex flex-col gap-3 rounded-lg border p-3">
      <h3 className="font-medium">{v.sku}</h3>
      <ErrorText message={a.error} />
      <div role="status" className="text-sm text-green-700 dark:text-green-400">
        {a.notice}
      </div>
      <form method="post" onSubmit={savePrice} className="flex flex-wrap items-end gap-3">
        <Field
          id={`label-${v.id}`}
          label={`ชื่อตัวเลือก (${v.sku})`}
          name="label"
          defaultValue={v.label}
          maxLength={100}
        />
        <Field
          id={`price-${v.id}`}
          label={`ราคา บาท (${v.sku})`}
          name="price"
          defaultValue={satangToBaht(v.priceMinor)}
          inputMode="decimal"
        />
        <Button type="submit" size="lg" disabled={a.busy}>
          บันทึกราคา {v.sku}
        </Button>
        {!v.isDefault && (
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={a.busy}
            onClick={toggleVariant}
          >
            {v.status === "ACTIVE" ? `เก็บ ${v.sku} ถาวร` : `ใช้งาน ${v.sku} อีกครั้ง`}
          </Button>
        )}
      </form>
      <form method="post" onSubmit={submitStock} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`kind-${v.id}`} className="text-sm font-medium">
            ประเภท ({v.sku})
          </label>
          <select
            id={`kind-${v.id}`}
            value={kind}
            onChange={(e) => setKind(e.target.value as "RECEIPT" | "ADJUSTMENT")}
            className={selectClass}
          >
            <option value="RECEIPT">รับเข้า</option>
            <option value="ADJUSTMENT">ปรับยอด (ใส่ค่าติดลบเพื่อลด)</option>
          </select>
        </div>
        <Field
          id={`quantity-${v.id}`}
          label={`จำนวน (${v.sku})`}
          name="quantity"
          inputMode="numeric"
          required
        />
        <Button type="submit" size="lg" disabled={a.busy}>
          บันทึกสต็อก {v.sku}
        </Button>
      </form>
      <details>
        <summary className="cursor-pointer text-sm">
          ประวัติสต็อก {v.sku} ({movements.length})
        </summary>
        {movements.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">ยังไม่มีรายการ</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">ประวัติสต็อก {v.sku}</caption>
              <thead>
                <tr className="border-b">
                  <th scope="col" className="p-2">
                    เวลา
                  </th>
                  <th scope="col" className="p-2">
                    ประเภท
                  </th>
                  <th scope="col" className="p-2">
                    เปลี่ยนยอดยังไม่ขาย
                  </th>
                  <th scope="col" className="p-2">
                    เปลี่ยนยอดจอง
                  </th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id} className="border-b">
                    <td className="p-2 whitespace-nowrap">{formatDate(m.createdAt)}</td>
                    <td className="p-2">{MOVEMENT_LABELS[m.kind] ?? m.kind}</td>
                    <td className="p-2">{m.unsoldDelta}</td>
                    <td className="p-2">{m.reservedDelta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}

function AddVariant({ productId, csrfToken }: { productId: string; csrfToken: string }) {
  const a = useAction(csrfToken);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const built = buildVariants([
      {
        sku: String(f.get("new-sku") ?? ""),
        label: String(f.get("new-label") ?? ""),
        options: String(f.get("new-options") ?? ""),
        price: String(f.get("new-price") ?? ""),
        stock: String(f.get("new-stock") ?? ""),
      },
    ]);
    if (!built.ok) return a.setError(built.error);
    const ok = await a.run(
      "POST",
      `/catalog/products/${productId}/variants`,
      built.variants[0],
      "เพิ่มตัวเลือกแล้ว",
      "SKU นี้มีอยู่แล้วในร้าน กรุณาใช้ SKU อื่น",
    );
    if (ok) form.reset();
  }

  return (
    <section aria-labelledby="add-h" className="flex flex-col gap-3">
      <h2 id="add-h" className="text-lg font-medium">
        เพิ่มตัวเลือก
      </h2>
      <ErrorText message={a.error} />
      <div role="status" className="text-sm text-green-700 dark:text-green-400">
        {a.notice}
      </div>
      <form method="post" onSubmit={submit} className="grid gap-3 sm:grid-cols-5">
        <Field id="new-sku" label="SKU ใหม่" required maxLength={64} />
        <Field id="new-label" label="ชื่อตัวเลือกใหม่" maxLength={100} />
        <Field id="new-options" label="ตัวเลือกใหม่ ชื่อ=ค่า" placeholder="สี=แดง, ไซซ์=M" />
        <Field id="new-price" label="ราคาใหม่ บาท" inputMode="decimal" required />
        <Field id="new-stock" label="สต็อกเริ่มต้นใหม่" inputMode="numeric" defaultValue="0" />
        <Button type="submit" disabled={a.busy} className="sm:col-span-5 sm:w-fit">
          เพิ่มตัวเลือก
        </Button>
      </form>
    </section>
  );
}
