import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { StoreActor } from "../auth/actor.js";
import { audit } from "../common/audit.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { applyMovement } from "./stock.js";

export interface VariantInput {
  sku: string;
  label: string;
  options: Record<string, string>;
  priceMinor: number;
  initialStock: number;
}

export interface ProductInput {
  name: string;
  category: string | null;
  description: string | null;
  salesUnit: string;
}

export interface VariantView {
  id: string;
  sku: string;
  label: string;
  options: Record<string, string>;
  priceMinor: number;
  isDefault: boolean;
  status: string;
  stock: { unsold: number; reserved: number; available: number; sold?: number };
}

export interface ProductView extends ProductInput {
  id: string;
  status: string;
  archivedAt: Date | null;
  variants: VariantView[];
}

const variantSelect = {
  id: true,
  sku: true,
  label: true,
  options: true,
  priceMinor: true,
  isDefault: true,
  status: true,
  inventoryAsVariant: { select: { unsoldQty: true, reservedQty: true } },
} satisfies Prisma.ProductVariantSelect;

type VariantRow = Prisma.ProductVariantGetPayload<{ select: typeof variantSelect }>;

const productSelect = {
  id: true,
  name: true,
  category: true,
  description: true,
  salesUnit: true,
  status: true,
  archivedAt: true,
  productVariantAsProducts: {
    select: variantSelect,
    orderBy: [{ isDefault: "desc" }, { sku: "asc" }],
  },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

function variantView(v: VariantRow, sold?: number): VariantView {
  const unsold = v.inventoryAsVariant?.unsoldQty ?? 0;
  const reserved = v.inventoryAsVariant?.reservedQty ?? 0;
  return {
    id: v.id,
    sku: v.sku,
    label: v.label,
    options: v.options as Record<string, string>,
    priceMinor: Number(v.priceMinor),
    isDefault: v.isDefault,
    status: v.status,
    stock: {
      unsold,
      reserved,
      available: unsold - reserved,
      ...(sold === undefined ? {} : { sold }),
    },
  };
}

function productView(p: ProductRow, sold?: Map<string, number>): ProductView {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    description: p.description,
    salesUnit: p.salesUnit,
    status: p.status,
    archivedAt: p.archivedAt,
    variants: p.productVariantAsProducts.map((v) =>
      variantView(v, sold ? (sold.get(v.id) ?? 0) : undefined),
    ),
  };
}

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    actor: StoreActor,
    q: {
      search?: string;
      category?: string;
      status: "ACTIVE" | "ARCHIVED";
      page: number;
      pageSize: number;
    },
  ): Promise<{ items: ProductView[]; total: number; page: number; pageSize: number }> {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const where: Prisma.ProductWhereInput = {
        merchantId: actor.merchantId,
        status: q.status,
        ...(q.category ? { category: q.category } : {}),
        ...(q.search
          ? {
              OR: [
                { name: { contains: q.search, mode: "insensitive" } },
                {
                  productVariantAsProducts: {
                    some: { sku: { contains: q.search, mode: "insensitive" } },
                  },
                },
              ],
            }
          : {}),
      };
      const [items, total] = [
        await tx.product.findMany({
          where,
          select: productSelect,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        await tx.product.count({ where }),
      ];
      return { items: items.map((p) => productView(p)), total, page: q.page, pageSize: q.pageSize };
    });
  }

  async get(actor: StoreActor, productId: string): Promise<ProductView> {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const p = await tx.product.findFirst({
        where: { id: productId, merchantId: actor.merchantId },
        select: productSelect,
      });
      if (!p) throw new NotFoundException();
      // Sold = completed SALE movements (FR-02.04).
      const sold = await tx.$queryRaw<{ variant_id: string; sold: number }[]>`
        SELECT i.variant_id, (-COALESCE(SUM(m.unsold_delta), 0))::int AS sold
        FROM inventories i LEFT JOIN stock_movements m
          ON m.merchant_id = i.merchant_id AND m.inventory_id = i.id AND m.kind = 'SALE'
        JOIN product_variants v ON v.merchant_id = i.merchant_id AND v.id = i.variant_id
        WHERE i.merchant_id = ${actor.merchantId}::uuid AND v.product_id = ${productId}::uuid
        GROUP BY i.variant_id`;
      return productView(p, new Map(sold.map((r) => [r.variant_id, r.sold])));
    });
  }

  async categories(actor: StoreActor): Promise<string[]> {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const rows = await tx.product.findMany({
        where: { merchantId: actor.merchantId, category: { not: null }, status: "ACTIVE" },
        distinct: ["category"],
        select: { category: true },
        orderBy: { category: "asc" },
      });
      return rows.map((r) => r.category as string);
    });
  }

  /** Creates a product with its variants (first is the default) and records each initial stock receipt. */
  async create(
    actor: StoreActor,
    product: ProductInput,
    variants: VariantInput[],
  ): Promise<ProductView> {
    const productId = randomUUID();
    try {
      await this.prisma.withTenant(actor.merchantId, async (tx) => {
        await tx.product.create({
          data: { id: productId, merchantId: actor.merchantId, ...product },
        });
        for (const [i, v] of variants.entries()) {
          await this.insertVariant(tx, actor, productId, v, i === 0);
        }
        await audit(tx, {
          merchantId: actor.merchantId,
          actorUserId: actor.userId,
          actorScope: "STORE",
          action: "catalog.product_create",
          resourceType: "product",
          resourceId: productId,
          outcome: "SUCCESS",
        });
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException("SKU already exists in this store");
      throw e;
    }
    return this.get(actor, productId);
  }

  private async insertVariant(
    tx: Prisma.TransactionClient,
    actor: StoreActor,
    productId: string,
    v: VariantInput,
    isDefault: boolean,
  ): Promise<void> {
    const variantId = randomUUID();
    const inventoryId = randomUUID();
    await tx.productVariant.create({
      data: {
        id: variantId,
        merchantId: actor.merchantId,
        productId,
        sku: v.sku,
        label: v.label,
        options: v.options,
        priceMinor: BigInt(v.priceMinor),
        isDefault,
      },
    });
    await tx.inventory.create({
      data: { id: inventoryId, merchantId: actor.merchantId, variantId },
    });
    if (v.initialStock > 0) {
      await applyMovement(tx, {
        merchantId: actor.merchantId,
        inventoryId,
        kind: "RECEIPT",
        unsoldDelta: v.initialStock,
        reservedDelta: 0,
        effectKey: `initial:${variantId}`,
        actorMemberId: actor.memberId,
      });
    }
  }

  async addVariant(actor: StoreActor, productId: string, v: VariantInput): Promise<ProductView> {
    try {
      await this.prisma.withTenant(actor.merchantId, async (tx) => {
        const product = await tx.product.findFirst({
          where: { id: productId, merchantId: actor.merchantId },
          select: { status: true, _count: { select: { productVariantAsProducts: true } } },
        });
        if (!product) throw new NotFoundException();
        if (product.status !== "ACTIVE") throw new BadRequestException("product is archived");
        await this.insertVariant(
          tx,
          actor,
          productId,
          v,
          product._count.productVariantAsProducts === 0,
        );
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException("SKU already exists in this store");
      throw e;
    }
    return this.get(actor, productId);
  }

  async update(
    actor: StoreActor,
    productId: string,
    input: Partial<ProductInput>,
  ): Promise<ProductView> {
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      const updated = await tx.product.updateMany({
        where: { id: productId, merchantId: actor.merchantId },
        data: input,
      });
      if (updated.count !== 1) throw new NotFoundException();
    });
    return this.get(actor, productId);
  }

  /**
   * Updates a variant's label, options, price or status. Price changes affect only future quotes:
   * order lines keep their own price snapshot (FR-02.01, BR-02).
   */
  async updateVariant(
    actor: StoreActor,
    variantId: string,
    input: {
      label?: string;
      options?: Record<string, string>;
      priceMinor?: number;
      status?: "ACTIVE" | "ARCHIVED";
    },
  ): Promise<ProductView> {
    const productId = await this.prisma.withTenant(actor.merchantId, async (tx) => {
      const variant = await tx.productVariant.findFirst({
        where: { id: variantId, merchantId: actor.merchantId },
        select: { productId: true },
      });
      if (!variant) throw new NotFoundException();
      await tx.productVariant.update({
        where: { id: variantId },
        data: {
          ...(input.label === undefined ? {} : { label: input.label }),
          ...(input.options === undefined ? {} : { options: input.options }),
          ...(input.priceMinor === undefined ? {} : { priceMinor: BigInt(input.priceMinor) }),
          ...(input.status === undefined ? {} : { status: input.status }),
        },
      });
      if (input.priceMinor !== undefined) {
        await audit(tx, {
          merchantId: actor.merchantId,
          actorUserId: actor.userId,
          actorScope: "STORE",
          action: "catalog.price_change",
          resourceType: "product_variant",
          resourceId: variantId,
          outcome: "SUCCESS",
          metadata: { priceMinor: input.priceMinor },
        });
      }
      return variant.productId;
    });
    return this.get(actor, productId);
  }

  /** Archive keeps the product and all history (BR-13); archived products are hidden from active lists. */
  async setArchived(actor: StoreActor, productId: string, archived: boolean): Promise<ProductView> {
    await this.prisma.withTenant(actor.merchantId, async (tx) => {
      const updated = await tx.product.updateMany({
        where: { id: productId, merchantId: actor.merchantId },
        data: {
          status: archived ? "ARCHIVED" : "ACTIVE",
          archivedAt: archived ? new Date() : null,
        },
      });
      if (updated.count !== 1) throw new NotFoundException();
      await audit(tx, {
        merchantId: actor.merchantId,
        actorUserId: actor.userId,
        actorScope: "STORE",
        action: archived ? "catalog.product_archive" : "catalog.product_unarchive",
        resourceType: "product",
        resourceId: productId,
        outcome: "SUCCESS",
      });
    });
    return this.get(actor, productId);
  }

  /** Manual stock receipt or adjustment; `requestKey` makes client retries safe. */
  async changeStock(
    actor: StoreActor,
    variantId: string,
    input: { kind: "RECEIPT" | "ADJUSTMENT"; quantity: number; requestKey: string },
  ): Promise<{ applied: boolean; stock: { unsold: number; reserved: number; available: number } }> {
    if (input.kind === "RECEIPT" && input.quantity <= 0)
      throw new BadRequestException("a receipt must add stock");
    if (input.quantity === 0) throw new BadRequestException("quantity cannot be zero");
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const inv = await tx.inventory.findFirst({
        where: { merchantId: actor.merchantId, variantId },
        select: { id: true },
      });
      if (!inv) throw new NotFoundException();
      const { applied, levels } = await applyMovement(tx, {
        merchantId: actor.merchantId,
        inventoryId: inv.id,
        kind: input.kind,
        unsoldDelta: input.quantity,
        reservedDelta: 0,
        effectKey: `manual:${input.requestKey}`,
        actorMemberId: actor.memberId,
      });
      return {
        applied,
        stock: {
          unsold: levels.unsoldQty,
          reserved: levels.reservedQty,
          available: levels.unsoldQty - levels.reservedQty,
        },
      };
    });
  }

  async movements(actor: StoreActor, variantId: string, limit: number) {
    return this.prisma.withTenant(actor.merchantId, async (tx) => {
      const inv = await tx.inventory.findFirst({
        where: { merchantId: actor.merchantId, variantId },
        select: { id: true },
      });
      if (!inv) throw new NotFoundException();
      return tx.stockMovement.findMany({
        where: { merchantId: actor.merchantId, inventoryId: inv.id },
        orderBy: { createdAt: "desc" },
        take: limit,
        select: {
          id: true,
          kind: true,
          unsoldDelta: true,
          reservedDelta: true,
          orderItemId: true,
          actorMemberId: true,
          createdAt: true,
        },
      });
    });
  }
}
