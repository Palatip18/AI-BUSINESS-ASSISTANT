// Repeatable, fully synthetic seed: platform accounts, one global service rate and two isolated stores.
// Run: pnpm --filter api db:seed. Safe to re-run: global rows use skipDuplicates, a store whose
// Merchant id already exists is skipped. No credentials, tokens or real identifiers are created.
import { createHash } from "node:crypto";
import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client.js";
import { platform, stores, type StoreSpec } from "./seed-data/stores.js";

config({ path: "../../.env", quiet: true });

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to seed: NODE_ENV is production.");
}
const databaseUrl = process.env.MIGRATION_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "MIGRATION_DATABASE_URL is not set (expected in the repository-root .env or the environment).",
  );
}
// Synthetic data only goes into development or test databases (names ending in _dev or _test).
const seedTarget = new URL(databaseUrl).pathname.slice(1);
if (!/_(dev|test)$/.test(seedTarget) && process.env.ALLOW_SEED !== "1") {
  throw new Error(
    `Refusing to seed database "${seedTarget}": name must end in _dev or _test (or set ALLOW_SEED=1).`,
  );
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl, options: "-c TimeZone=UTC" }),
});

// Deterministic UUIDv5-style id from a name.
const NAMESPACE = "6f1d2c3a-0000-4000-8000-5eed0000abcd";
function uid(name: string): string {
  const h = createHash("sha1")
    .update(NAMESPACE + ":" + name)
    .digest();
  h[6] = (h.readUInt8(6) & 0x0f) | 0x50;
  h[8] = (h.readUInt8(8) & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

// Fixed clock: minutes after 2026-12-01T09:00:00+07:00.
const BASE_MS = new Date("2026-12-01T09:00:00+07:00").getTime();
const at = (minutes: number) => new Date(BASE_MS + minutes * 60_000);
const sha256 = (text: string) => new Uint8Array(createHash("sha256").update(text).digest());

type Tx = Prisma.TransactionClient;

async function seedPlatform() {
  const owner = uid("platform:owner");
  const staff = uid("platform:staff");
  await prisma.userAccount.createMany({
    data: [
      { id: owner, email: platform.ownerEmail, createdAt: at(0) },
      { id: staff, email: platform.staffEmail, createdAt: at(0) },
    ],
    skipDuplicates: true,
  });
  await prisma.platformRole.createMany({
    data: [
      { id: uid("platform:role:owner"), userId: owner, role: "PLATFORM_OWNER" },
      { id: uid("platform:role:staff"), userId: staff, role: "PLATFORM_STAFF" },
    ],
    skipDuplicates: true,
  });
  await prisma.serviceRate.createMany({
    data: [
      {
        id: uid("platform:rate:1"),
        publishedByRoleId: uid("platform:role:owner"),
        provider: "synthetic",
        model: "synthetic-fixture-model",
        category: "LLM_INPUT_TOKENS",
        version: 1,
        unit: "token",
        unitsPerPrice: 1000n,
        priceMinor: 5n,
        effectiveFrom: at(0),
      },
    ],
    skipDuplicates: true,
  });
}

async function seedStore(s: StoreSpec) {
  const k = s.key;
  const merchantId = uid(`${k}:merchant`);
  if (await prisma.merchant.findUnique({ where: { id: merchantId } })) {
    console.log(`Store ${k.toUpperCase()}: already seeded, skipped`);
    return;
  }
  const ownerUser = uid(`${k}:user:owner`);
  const staffUser = uid(`${k}:user:staff`);
  const ownerMember = uid(`${k}:member:owner`);
  const staffMember = uid(`${k}:member:staff`);
  const channelId = uid(`${k}:channel`);
  const walletId = uid(`${k}:wallet`);
  const scheduleId = uid(`${k}:schedule`);
  const topUpId = uid(`${k}:topup`);
  const platformOwnerUser = uid("platform:owner");

  await prisma.$transaction(
    async (tx: Tx) => {
      await tx.$executeRaw`SELECT set_config('app.merchant_id', ${merchantId}, true)`;

      // Identity (global tables). Owner membership must exist before commit.
      await tx.userAccount.createMany({
        data: [
          { id: ownerUser, email: s.ownerEmail, createdAt: at(0) },
          { id: staffUser, email: s.staffEmail, createdAt: at(0) },
        ],
      });
      await tx.merchant.create({
        data: { id: merchantId, ownerId: ownerUser, name: s.name, slug: s.slug, createdAt: at(1) },
      });
      await tx.merchantMember.createMany({
        data: [
          { id: ownerMember, merchantId, userId: ownerUser, role: "OWNER", createdAt: at(1) },
          { id: staffMember, merchantId, userId: staffUser, role: "STAFF", createdAt: at(2) },
        ],
      });
      await tx.merchantSettings.create({
        data: {
          id: uid(`${k}:settings`),
          merchantId,
          aiEnabled: false,
          holdMinutes: s.holdMinutes,
          salesPolicy: s.salesPolicy,
          paymentPolicy: s.paymentPolicy,
          shippingPolicy: s.shippingPolicy,
          shippingFeeMinor: s.shippingFeeMinor,
          freeShippingMinSubtotalMinor: s.freeShippingMinSubtotalMinor,
          bankInstruction: s.bankInstruction,
          updatedAt: at(3),
        },
      });
      // Channel stays PENDING: no bot id, no credentials.
      await tx.salesChannel.create({
        data: {
          id: channelId,
          merchantId,
          type: "LINE_OA",
          webhookBinding: s.webhookBinding,
          status: "PENDING",
        },
      });

      // Reports
      await tx.reportSchedule.create({
        data: {
          id: scheduleId,
          merchantId,
          updatedByMemberId: ownerMember,
          enabled: false,
          deliveryEnabled: false,
          localTime: new Date(`1970-01-01T${s.reportTime}.000Z`),
          updatedAt: at(3),
          maxSendsPerRun: 10,
        },
      });
      await tx.reportRecipient.create({
        data: {
          id: uid(`${k}:recipient:owner`),
          merchantId,
          scheduleId,
          memberId: ownerMember,
          channelId,
          lineUserId: `synthetic-line-recipient-${k}`,
          status: "PENDING",
          displayLabel: "Synthetic owner recipient",
        },
      });

      // Catalog: one product + default variant + inventory per SKU. Inventory is the final state after
      // the orders below (reserved by order 2, sold by order 3).
      const reservedByIdx: Record<number, number> = { 1: 2 };
      const soldByIdx: Record<number, number> = { 2: 1 };
      for (const [i, p] of s.products.entries()) {
        const productId = uid(`${k}:product:${i}`);
        const variantId = uid(`${k}:variant:${i}`);
        const inventoryId = uid(`${k}:inventory:${i}`);
        await tx.product.create({
          data: {
            id: productId,
            merchantId,
            name: p.name,
            category: p.category,
            description: p.description,
            salesUnit: p.salesUnit,
          },
        });
        await tx.productVariant.create({
          data: {
            id: variantId,
            merchantId,
            productId,
            sku: p.sku,
            label: p.label,
            options: p.options,
            priceMinor: p.priceMinor,
            isDefault: true,
          },
        });
        await tx.inventory.create({
          data: {
            id: inventoryId,
            merchantId,
            variantId,
            unsoldQty: p.stock - (soldByIdx[i] ?? 0),
            reservedQty: reservedByIdx[i] ?? 0,
            updatedAt: at(60),
          },
        });
        await tx.stockMovement.create({
          data: {
            id: uid(`${k}:movement:initial:${i}`),
            merchantId,
            inventoryId,
            actorMemberId: ownerMember,
            kind: "RECEIPT",
            unsoldDelta: p.stock,
            reservedDelta: 0,
            effectKey: `synthetic:${k}:initial:${i}`,
            createdAt: at(10),
          },
        });
      }

      // Customers, identities, conversations
      for (const [i, c] of s.customers.entries()) {
        await tx.customer.create({
          data: { id: uid(`${k}:customer:${i}`), merchantId, displayName: c.name, phone: c.phone },
        });
        await tx.customerIdentity.create({
          data: {
            id: uid(`${k}:identity:${i}`),
            merchantId,
            customerId: uid(`${k}:customer:${i}`),
            channelId,
            providerUserId: c.providerUserId,
            linkedAt: at(20 + i),
          },
        });
        await tx.conversation.create({
          data: {
            id: uid(`${k}:conversation:${i}`),
            merchantId,
            customerId: uid(`${k}:customer:${i}`),
            channelId,
            updatedAt: at(120 + i),
          },
        });
      }

      // Webhook event that confirms order 2 (synthetic, never delivered by LINE).
      const webhookEventId = uid(`${k}:webhook:1`);
      await tx.webhookEvent.create({
        data: {
          id: webhookEventId,
          merchantId,
          channelId,
          providerEventId: `synthetic-event-${k}-1`,
          destination: "synthetic-destination",
          receivedAt: at(100),
          status: "PROCESSED",
          processedAt: at(100),
          verifiedConfigRevision: 1,
        },
      });

      // Orders. Lines are inserted while DRAFT, then the order is advanced.
      const orders = [
        { n: 1, cust: 0, prod: 0, qty: 1, state: "DRAFT" },
        { n: 2, cust: 1, prod: 1, qty: 2, state: "RESERVED_WAITING_PAYMENT" },
        { n: 3, cust: 0, prod: 2, qty: 1, state: "COMPLETED" },
      ];
      for (const o of orders) {
        const orderId = uid(`${k}:order:${o.n}`);
        const itemId = uid(`${k}:item:${o.n}`);
        const p = s.products[o.prod];
        if (!p) throw new Error(`seed order ${o.n}: product index ${o.prod} is missing`);
        const subtotal = p.priceMinor * BigInt(o.qty);
        const shipping =
          s.freeShippingMinSubtotalMinor !== null && subtotal >= s.freeShippingMinSubtotalMinor
            ? 0n
            : s.shippingFeeMinor;
        const created = at(60 + o.n * 10);
        await tx.order.create({
          data: {
            id: orderId,
            merchantId,
            customerId: uid(`${k}:customer:${o.cust}`),
            conversationId: uid(`${k}:conversation:${o.cust}`),
            createdByMemberId: o.n === 3 ? staffMember : null,
            number: `${k.toUpperCase()}-${String(o.n).padStart(4, "0")}`,
            totalMinor: subtotal,
            createdAt: created,
          },
        });
        await tx.orderItem.create({
          data: {
            id: itemId,
            merchantId,
            orderId,
            variantId: uid(`${k}:variant:${o.prod}`),
            skuSnapshot: p.sku,
            nameSnapshot: p.name,
            salesUnitSnapshot: p.salesUnit,
            unitPriceMinor: p.priceMinor,
            qty: o.qty,
          },
        });
        const events: { type: string; from: string | null; to: string }[] = [
          { type: "ORDER_CREATED", from: null, to: "DRAFT" },
        ];

        if (o.state !== "DRAFT") {
          const confirmationId = uid(`${k}:confirmation:${o.n}`);
          const confirmedAt = at(100 + o.n * 5);
          await tx.orderConfirmation.create({
            data: {
              id: confirmationId,
              merchantId,
              orderId,
              // Order 2 is confirmed by the customer webhook event, order 3 by a staff member.
              webhookEventId: o.n === 2 ? webhookEventId : null,
              actorMemberId: o.n === 2 ? null : staffMember,
              orderVersion: 2,
              summaryHash: sha256(`synthetic-summary:${k}:${o.n}`),
              idempotencyKey: `synthetic-confirm-${k}-${o.n}`,
              confirmedAt,
            },
          });
          const inventoryId = uid(`${k}:inventory:${o.prod}`);
          await tx.stockReservation.create({
            data: {
              id: uid(`${k}:reservation:${o.n}`),
              merchantId,
              orderItemId: itemId,
              inventoryId,
              confirmationId,
              qty: o.qty,
              state: o.n === 3 ? "SOLD" : "HELD",
              expiresAt: new Date(confirmedAt.getTime() + s.holdMinutes * 60_000),
              resolvedAt: o.n === 3 ? at(200) : null,
            },
          });
          await tx.stockMovement.create({
            data: {
              id: uid(`${k}:movement:reserve:${o.n}`),
              merchantId,
              inventoryId,
              orderItemId: itemId,
              kind: "RESERVE",
              unsoldDelta: 0,
              reservedDelta: o.qty,
              effectKey: `synthetic:${k}:reserve:${o.n}`,
              createdAt: confirmedAt,
            },
          });
          events.push({ type: "ORDER_CONFIRMED", from: "DRAFT", to: "RESERVED_WAITING_PAYMENT" });
        }

        if (o.state === "COMPLETED") {
          await tx.stockMovement.create({
            data: {
              id: uid(`${k}:movement:commit:${o.n}`),
              merchantId,
              inventoryId: uid(`${k}:inventory:${o.prod}`),
              orderItemId: itemId,
              kind: "SALE",
              unsoldDelta: -o.qty,
              reservedDelta: -o.qty,
              effectKey: `synthetic:${k}:commit:${o.n}`,
              createdAt: at(200),
            },
          });
          await tx.payment.create({
            data: {
              id: uid(`${k}:payment:${o.n}`),
              merchantId,
              orderId,
              reviewerMemberId: staffMember,
              amountMinor: subtotal + shipping,
              reference: `SYN-${k.toUpperCase()}-PAY-000${o.n}`,
              status: "CONFIRMED",
              confirmedAt: at(150),
              createdAt: at(140),
            },
          });
          await tx.shippingRecord.create({
            data: {
              id: uid(`${k}:shipping:${o.n}`),
              merchantId,
              orderId,
              updatedByMemberId: staffMember,
              carrier: "SYNTHETIC-POST",
              trackingCode: `SYN-${k.toUpperCase()}-TRACK-000${o.n}`,
              status: "COMPLETED",
              shippedAt: at(180),
              completedAt: at(300),
            },
          });
          events.push(
            {
              type: "PAYMENT_CONFIRMED",
              from: "RESERVED_WAITING_PAYMENT",
              to: "PAID_WAITING_ADDRESS",
            },
            { type: "ADDRESS_RECEIVED", from: "PAID_WAITING_ADDRESS", to: "READY_TO_SHIP" },
            { type: "SHIPPED", from: "READY_TO_SHIP", to: "SHIPPED" },
            { type: "COMPLETED", from: "SHIPPED", to: "COMPLETED" },
          );
        }

        // Advance the order (version = 1 + number of transitions).
        if (o.state !== "DRAFT") {
          await tx.order.update({
            where: { id: orderId },
            data: {
              state: o.state,
              version: events.length,
              shippingMinor: shipping,
              totalMinor: subtotal + shipping,
              ...(o.n === 3
                ? {
                    recipientName: `Test Recipient ${k.toUpperCase()}`,
                    phone: "080-000-9999",
                    address: "99 Example Road, Testville 00000 (synthetic)",
                  }
                : {}),
            },
          });
        }
        for (const [j, e] of events.entries()) {
          await tx.orderEvent.create({
            data: {
              id: uid(`${k}:orderevent:${o.n}:${j}`),
              merchantId,
              orderId,
              actorMemberId: e.type === "ORDER_CREATED" || o.n === 3 ? staffMember : null,
              type: e.type,
              oldState: e.from,
              newState: e.to,
              idempotencyKey: `synthetic-event-${k}-${o.n}-${j}`,
              createdAt: at(60 + o.n * 10 + j * 10),
            },
          });
        }
      }

      // Messages (after orders so a message can reference one).
      for (const [i, c] of s.customers.entries()) {
        const conversationId = uid(`${k}:conversation:${i}`);
        await tx.message.createMany({
          data: [
            {
              id: uid(`${k}:message:${i}:1`),
              merchantId,
              conversationId,
              direction: "INBOUND",
              senderType: "CUSTOMER",
              body: `Hello from ${c.name}, is this in stock?`,
              kind: "TEXT",
              deliveryStatus: "RECEIVED",
              providerMessageId: `synthetic-msg-${k}-${i}-1`,
              createdAt: at(30 + i),
            },
            {
              id: uid(`${k}:message:${i}:2`),
              merchantId,
              conversationId,
              direction: "OUTBOUND",
              senderType: "STAFF",
              humanSenderId: staffMember,
              body: "Yes, we have it. Would you like to order?",
              kind: "TEXT",
              deliveryStatus: "SENT",
              providerMessageId: `synthetic-msg-${k}-${i}-2`,
              createdAt: at(35 + i),
            },
            {
              id: uid(`${k}:message:${i}:3`),
              merchantId,
              conversationId,
              orderId: uid(`${k}:order:${i === 0 ? 1 : 2}`),
              direction: "INBOUND",
              senderType: "CUSTOMER",
              body: "Yes please, confirm my order.",
              kind: "TEXT",
              deliveryStatus: "RECEIVED",
              providerMessageId: `synthetic-msg-${k}-${i}-3`,
              createdAt: at(40 + i),
            },
          ],
        });
      }

      // Knowledge: one approved current item with 1-2 chunks, embeddings intentionally NULL.
      const itemId = uid(`${k}:knowledge:item`);
      await tx.knowledgeItem.create({
        data: {
          id: itemId,
          merchantId,
          approvedByMemberId: ownerMember,
          familyId: uid(`${k}:knowledge:family`),
          version: 1,
          kind: s.knowledge.kind,
          title: s.knowledge.title,
          body: s.knowledge.body,
          status: "APPROVED",
          indexStatus: "PENDING",
          isCurrent: true,
          effectiveFrom: at(0),
          approvedAt: at(5),
        },
      });
      for (const [i, text] of s.knowledge.chunks.entries()) {
        await tx.knowledgeChunk.create({
          data: {
            id: uid(`${k}:knowledge:chunk:${i}`),
            merchantId,
            itemId,
            ordinal: i,
            content: text,
            embeddingModel: "synthetic-fixture",
            embeddingDimensions: 1536,
            contentHash: sha256(text),
            indexGeneration: 1,
          },
        });
      }

      // Support case on the completed order of customer 0.
      const caseId = uid(`${k}:case:1`);
      await tx.supportCase.create({
        data: {
          id: caseId,
          merchantId,
          customerId: uid(`${k}:customer:0`),
          conversationId: uid(`${k}:conversation:0`),
          orderId: uid(`${k}:order:3`),
          assignedMemberId: staffMember,
          category: "DELIVERY_QUESTION",
          dedupKey: `synthetic-case-${k}-1`,
          reason: "Customer asks where the parcel is (synthetic).",
          customerReported: "Parcel not seen yet (synthetic).",
          status: "OPEN",
          createdAt: at(320),
        },
      });
      await tx.supportCaseEvent.create({
        data: {
          id: uid(`${k}:caseevent:1`),
          merchantId,
          caseId,
          actorMemberId: staffMember,
          type: "OPENED",
          note: "Opened for synthetic fixture.",
          createdAt: at(320),
        },
      });

      // Credit: simulated top-up, ledger entry and a wallet that equals the ledger sum.
      await tx.creditWallet.create({
        data: {
          id: walletId,
          merchantId,
          balanceMinor: s.topUpMinor,
          heldMinor: 0n,
          updatedAt: at(8),
        },
      });
      await tx.creditTopUp.create({
        data: {
          id: topUpId,
          merchantId,
          walletId,
          requestedByMemberId: ownerMember,
          reviewedByRoleId: uid("platform:role:owner"),
          mode: k === "a" ? "SIMULATED_TRANSFER" : "SIMULATED_QR",
          amountMinor: s.topUpMinor,
          state: "CONFIRMED",
          externalRef: null,
          idempotencyKey: `synthetic-topup-${k}-1`,
          reviewedAt: at(7),
          createdAt: at(6),
        },
      });
      await tx.creditLedger.create({
        data: {
          id: uid(`${k}:ledger:1`),
          merchantId,
          walletId,
          topupId: topUpId,
          actorUserId: platformOwnerUser,
          kind: "TOPUP",
          balanceDelta: s.topUpMinor,
          heldDelta: 0n,
          effectKey: `synthetic:${k}:topup:1`,
          createdAt: at(8),
        },
      });

      await tx.auditLog.create({
        data: {
          id: uid(`${k}:audit:1`),
          merchantId,
          actorUserId: ownerUser,
          actorScope: "MERCHANT",
          action: "SYNTHETIC_SEED",
          resourceType: "merchant",
          resourceId: merchantId,
          outcome: "SUCCESS",
          metadata: { synthetic: true },
          createdAt: at(4),
        },
      });
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
  console.log(`Store ${k.toUpperCase()}: seeded (${s.slug})`);
}

async function main() {
  await seedPlatform();
  console.log("Platform accounts and service rate: ensured");
  for (const s of stores) await seedStore(s);
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
