import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentActor, type StoreActor, StoreRoles } from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { CatalogService, type ProductInput, type VariantInput } from "./catalog.service.js";
import { Track } from "../metrics/track.js";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable();
// Store-defined options such as color/size/volume; values are plain text.
const options = z
  .record(text(40), text(80))
  .refine((o) => Object.keys(o).length <= 10, "at most 10 options");
const price = z.number().int().min(0).max(100_000_000_00);

const variantBody = z
  .object({
    sku: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "SKU: letters, digits, . _ - (max 64)"),
    label: text(120),
    options: options.default({}),
    priceMinor: price,
    initialStock: z.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();

const productFields = {
  name: text(200),
  category: optionalText(80),
  description: optionalText(4000),
  salesUnit: text(40),
};

const createBody = z
  .object({ ...productFields, variants: z.array(variantBody).min(1).max(50) })
  .strict()
  .refine(
    (p) => new Set(p.variants.map((v) => v.sku.toUpperCase())).size === p.variants.length,
    "duplicate SKU",
  );

const updateBody = z.object(productFields).partial().strict();

const variantUpdateBody = z
  .object({ label: text(120), options, priceMinor: price, status: z.enum(["ACTIVE", "ARCHIVED"]) })
  .partial()
  .strict();

const stockBody = z
  .object({
    kind: z.enum(["RECEIPT", "ADJUSTMENT"]),
    quantity: z.number().int().min(-1_000_000).max(1_000_000),
    requestKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
  })
  .strict();

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).default("ACTIVE"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Products and inventory: Store Owner and Store Staff (SRS §3.2). */
@ApiTags("catalog")
@StoreRoles("OWNER", "STAFF")
@Controller("catalog")
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("products")
  list(@CurrentActor() actor: StoreActor, @Query() raw: Record<string, string>) {
    const q = new ZodBody(listQuery).transform(raw);
    return this.catalog.list(actor, {
      status: q.status,
      page: q.page,
      pageSize: q.pageSize,
      ...(q.search ? { search: q.search } : {}),
      ...(q.category ? { category: q.category } : {}),
    });
  }

  @Get("categories")
  categories(@CurrentActor() actor: StoreActor) {
    return this.catalog.categories(actor);
  }

  @Get("products/:id")
  get(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.get(actor, id);
  }

  @Track("PRODUCT_CREATE")
  @Post("products")
  create(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(createBody)) body: z.infer<typeof createBody>,
  ) {
    const { variants, ...product } = body;
    return this.catalog.create(actor, product, variants);
  }

  @Patch("products/:id")
  update(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(updateBody)) body: Partial<ProductInput>,
  ) {
    return this.catalog.update(actor, id, body);
  }

  @Post("products/:id/archive")
  archive(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.setArchived(actor, id, true);
  }

  @Post("products/:id/unarchive")
  unarchive(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.setArchived(actor, id, false);
  }

  @Post("products/:id/variants")
  addVariant(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(variantBody)) body: VariantInput,
  ) {
    return this.catalog.addVariant(actor, id, body);
  }

  @Patch("variants/:id")
  updateVariant(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(variantUpdateBody)) body: z.infer<typeof variantUpdateBody>,
  ) {
    return this.catalog.updateVariant(actor, id, body);
  }

  @Track("STOCK_CHANGE", "BACKEND", { idempotencyField: "requestKey" })
  @Post("variants/:id/stock")
  stock(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(stockBody)) body: z.infer<typeof stockBody>,
  ) {
    return this.catalog.changeStock(actor, id, body);
  }

  @Get("variants/:id/movements")
  movements(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalog.movements(actor, id, 100);
  }
}
