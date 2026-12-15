"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field, selectClass } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import type { Product } from "@/lib/catalog";
import { satangToBaht } from "@/lib/format";
import { parseQty } from "@/lib/orders";

type Customer = { id: string; displayName: string; phone: string | null };
type Line = { variantId: string; sku: string; label: string; priceMinor: number; qty: string };

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`/api${path}`, { credentials: "same-origin" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export function OrderCreate({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [custSearch, setCustSearch] = useState("");
  const [custResults, setCustResults] = useState<Customer[] | null>(null);
  const [prodSearch, setProdSearch] = useState("");
  const [products, setProducts] = useState<Product[] | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  async function searchCustomers() {
    const q = new URLSearchParams({ pageSize: "10" });
    if (custSearch.trim()) q.set("search", custSearch.trim());
    const r = await getJson<{ items: Customer[] }>(`/customers?${q}`);
    if (!r) return setError("ค้นหาลูกค้าไม่สำเร็จ");
    setError(null);
    setCustResults(r.items);
  }

  async function createCustomer(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const displayName = String(f.get("newName") ?? "").trim();
    if (!displayName) return setError("กรุณากรอกชื่อลูกค้า");
    setBusy(true);
    setError(null);
    const res = await postJson<{ id: string; displayName: string }>(
      "/customers",
      {
        displayName,
        phone: String(f.get("newPhone") ?? "").trim() || null,
        address: String(f.get("newAddress") ?? "").trim() || null,
      },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setCustomer({ id: res.data.id, displayName: res.data.displayName, phone: null });
  }

  async function searchProducts() {
    const q = new URLSearchParams({ status: "ACTIVE", pageSize: "10" });
    if (prodSearch.trim()) q.set("search", prodSearch.trim());
    const r = await getJson<{ items: Product[] }>(`/catalog/products?${q}`);
    if (!r) return setError("ค้นหาสินค้าไม่สำเร็จ");
    setError(null);
    setProducts(r.items);
  }

  function addLine(p: Product, v: Product["variants"][number]) {
    setLines((ls) =>
      ls.some((l) => l.variantId === v.id)
        ? ls
        : [
            ...ls,
            {
              variantId: v.id,
              sku: v.sku,
              label: p.name + (v.label && v.label !== v.sku ? ` ${v.label}` : ""),
              priceMinor: v.priceMinor,
              qty: "1",
            },
          ],
    );
  }

  async function createOrder() {
    if (!customer) return setError("กรุณาเลือกลูกค้า");
    if (lines.length === 0) return setError("กรุณาเพิ่มสินค้าอย่างน้อย 1 รายการ");
    const items: { variantId: string; qty: number }[] = [];
    for (const l of lines) {
      const qty = parseQty(l.qty);
      if (qty === null) return setError(`จำนวนของ ${l.sku} ต้องเป็นจำนวนเต็มบวก`);
      items.push({ variantId: l.variantId, qty });
    }
    setBusy(true);
    setError(null);
    const res = await postJson<{ id: string }>(
      "/orders",
      { customerId: customer.id, items },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) return setError(res.message);
    router.push(`/dashboard/orders/${res.data.id}`);
  }

  return (
    <div className="flex flex-col gap-8">
      <ErrorText message={error} />

      <section aria-labelledby="cust-h" className="flex flex-col gap-3">
        <h2 id="cust-h" className="text-lg font-medium">
          1. ลูกค้า
        </h2>
        {customer ? (
          <p className="flex flex-wrap items-center gap-3">
            <span>
              ลูกค้าที่เลือก: <strong>{customer.displayName}</strong>
            </span>
            <Button type="button" variant="outline" onClick={() => setCustomer(null)}>
              เปลี่ยนลูกค้า
            </Button>
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Field
                id="custSearch"
                label="ค้นหาลูกค้า"
                value={custSearch}
                onChange={(e) => setCustSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void searchCustomers();
                  }
                }}
                placeholder="ชื่อหรือเบอร์โทร"
              />
              <Button type="button" size="lg" onClick={searchCustomers}>
                ค้นหาลูกค้า
              </Button>
            </div>
            {custResults && custResults.length === 0 && (
              <p className="text-sm text-muted-foreground">ไม่พบลูกค้า</p>
            )}
            {custResults && custResults.length > 0 && (
              <ul className="flex flex-col gap-2">
                {custResults.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 text-sm">
                    <span>
                      {c.displayName}
                      {c.phone ? ` (${c.phone})` : ""}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`เลือกลูกค้า ${c.displayName}`}
                      onClick={() => setCustomer(c)}
                    >
                      เลือก
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form
              method="post"
              onSubmit={createCustomer}
              className="grid gap-3 rounded-lg border p-3 sm:grid-cols-3"
              aria-label="เพิ่มลูกค้าใหม่"
            >
              <Field id="newName" label="ชื่อลูกค้าใหม่" maxLength={200} />
              <Field id="newPhone" label="เบอร์โทร" maxLength={30} />
              <Field id="newAddress" label="ที่อยู่" maxLength={500} />
              <Button type="submit" disabled={busy} className="w-fit">
                เพิ่มลูกค้า
              </Button>
            </form>
          </>
        )}
      </section>

      <section aria-labelledby="items-h" className="flex flex-col gap-3">
        <h2 id="items-h" className="text-lg font-medium">
          2. สินค้า
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <Field
            id="prodSearch"
            label="ค้นหาสินค้า"
            value={prodSearch}
            onChange={(e) => setProdSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void searchProducts();
              }
            }}
            placeholder="ชื่อสินค้าหรือ SKU"
          />
          <Button type="button" size="lg" onClick={searchProducts}>
            ค้นหาสินค้า
          </Button>
        </div>
        {products && products.length === 0 && (
          <p className="text-sm text-muted-foreground">ไม่พบสินค้า</p>
        )}
        {products?.flatMap((p) =>
          p.variants
            .filter((v) => v.status === "ACTIVE")
            .map((v) => (
              <div key={v.id} className="flex flex-wrap items-center gap-3 text-sm">
                <span>
                  {p.name} {v.label !== v.sku ? v.label : ""} ({v.sku}) ·{" "}
                  {satangToBaht(v.priceMinor)} บาท · พร้อมขาย {v.stock.available}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`เพิ่ม ${v.sku}`}
                  onClick={() => addLine(p, v)}
                >
                  เพิ่ม
                </Button>
              </div>
            )),
        )}

        {lines.length > 0 && (
          <ul className="flex flex-col gap-2 rounded-lg border p-3">
            {lines.map((l, i) => (
              <li key={l.variantId} className="flex flex-wrap items-end gap-3 text-sm">
                <span className="min-w-40">
                  {l.label} ({l.sku}) · {satangToBaht(l.priceMinor)} บาท
                </span>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`qty-${i}`} className="text-xs font-medium">
                    จำนวน ({l.sku})
                  </label>
                  <input
                    id={`qty-${i}`}
                    inputMode="numeric"
                    value={l.qty}
                    onChange={(e) =>
                      setLines((ls) =>
                        ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)),
                      )
                    }
                    className={`${selectClass} w-24`}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`ลบ ${l.sku}`}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  ลบ
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Button type="button" disabled={busy} className="w-fit" onClick={createOrder}>
        สร้างร่างคำสั่งซื้อ
      </Button>
    </div>
  );
}
