// Fully synthetic store fixtures. Names, phones, e-mails and ids are obviously fake.
// Money is integer satang. Order of `products`: [0] shared tee, [1] shared mug, [2] store-only SKU.

export interface ProductSpec {
  sku: string;
  name: string;
  category: string;
  description: string;
  salesUnit: string;
  label: string;
  options: Record<string, string>;
  priceMinor: bigint;
  stock: number;
}

export interface CustomerSpec {
  name: string;
  phone: string;
  providerUserId: string;
}

export interface StoreSpec {
  key: "a" | "b";
  name: string;
  slug: string;
  ownerEmail: string;
  staffEmail: string;
  holdMinutes: number;
  salesPolicy: string;
  paymentPolicy: string;
  shippingPolicy: string;
  shippingFeeMinor: bigint;
  freeShippingMinSubtotalMinor: bigint | null;
  bankInstruction: string;
  webhookBinding: string;
  products: ProductSpec[];
  customers: CustomerSpec[];
  knowledge: { kind: string; title: string; body: string; chunks: string[] };
  topUpMinor: bigint;
  reportTime: string; // HH:MM:SS local time
}

export const platform = {
  ownerEmail: "platform-owner@example.test",
  staffEmail: "platform-staff@example.test",
};

export const stores: StoreSpec[] = [
  {
    key: "a",
    name: "Synthetic Store A (Fixture)",
    slug: "synthetic-store-a",
    ownerEmail: "owner-a@example.test",
    staffEmail: "staff-a@example.test",
    holdMinutes: 30,
    salesPolicy: "Synthetic policy A: all prices include VAT. Items are sold as listed.",
    paymentPolicy: "Synthetic policy A: bank transfer only, send the slip within the hold time.",
    shippingPolicy: "Synthetic policy A: ships within 2 business days with SYNTHETIC-POST.",
    shippingFeeMinor: 5000n,
    freeShippingMinSubtotalMinor: 100000n,
    bankInstruction: "Synthetic bank instruction A: account 000-0-00001-0 (not a real account).",
    webhookBinding: "00000000-0000-4000-8000-00000000a001",
    products: [
      {
        sku: "TEE-BLK-M",
        name: "Basic Tee Black",
        category: "Apparel",
        description: "Synthetic black cotton tee, size M.",
        salesUnit: "piece",
        label: "Black / M",
        options: { color: "black", size: "M" },
        priceMinor: 29900n,
        stock: 40,
      },
      {
        sku: "MUG-WHT-STD",
        name: "Ceramic Mug White",
        category: "Homeware",
        description: "Synthetic white ceramic mug, standard size.",
        salesUnit: "piece",
        label: "White / Standard",
        options: { color: "white", size: "standard" },
        priceMinor: 15900n,
        stock: 25,
      },
      {
        sku: "CAP-NVY-FRE",
        name: "Dad Cap Navy",
        category: "Apparel",
        description: "Synthetic navy cap, free size (Store A only).",
        salesUnit: "piece",
        label: "Navy / Free",
        options: { color: "navy", size: "free" },
        priceMinor: 24900n,
        stock: 15,
      },
    ],
    customers: [
      { name: "Test Customer A1", phone: "080-000-0001", providerUserId: "synthetic-user-a-1" },
      { name: "Test Customer A2", phone: "080-000-0002", providerUserId: "synthetic-user-a-2" },
    ],
    knowledge: {
      kind: "POLICY",
      title: "Return policy (synthetic A)",
      body: "Synthetic Store A accepts returns of unused items within 7 days of delivery. Customers pay return shipping.",
      chunks: [
        "Synthetic Store A accepts returns of unused items within 7 days of delivery.",
        "Customers of Synthetic Store A pay return shipping.",
      ],
    },
    topUpMinor: 100000n,
    reportTime: "18:30:00",
  },
  {
    key: "b",
    name: "Synthetic Store B (Fixture)",
    slug: "synthetic-store-b",
    ownerEmail: "owner-b@example.test",
    staffEmail: "staff-b@example.test",
    holdMinutes: 60,
    salesPolicy: "Synthetic policy B: prices exclude VAT. All sales final on sale items.",
    paymentPolicy: "Synthetic policy B: bank transfer or QR, send the slip within the hold time.",
    shippingPolicy: "Synthetic policy B: ships within 5 business days with SYNTHETIC-POST.",
    shippingFeeMinor: 6000n,
    freeShippingMinSubtotalMinor: null,
    bankInstruction: "Synthetic bank instruction B: account 000-0-00002-0 (not a real account).",
    webhookBinding: "00000000-0000-4000-8000-00000000b001",
    products: [
      {
        sku: "TEE-BLK-M",
        name: "Premium Tee Black",
        category: "Apparel",
        description: "Synthetic premium black tee, size M.",
        salesUnit: "piece",
        label: "Black / M",
        options: { color: "black", size: "M" },
        priceMinor: 34900n,
        stock: 12,
      },
      {
        sku: "MUG-WHT-STD",
        name: "Enamel Mug White",
        category: "Homeware",
        description: "Synthetic white enamel mug, standard size.",
        salesUnit: "piece",
        label: "White / Standard",
        options: { color: "white", size: "standard" },
        priceMinor: 12900n,
        stock: 60,
      },
      {
        sku: "TOTE-NAT-STD",
        name: "Canvas Tote Natural",
        category: "Bags",
        description: "Synthetic natural canvas tote (Store B only).",
        salesUnit: "piece",
        label: "Natural / Standard",
        options: { color: "natural", size: "standard" },
        priceMinor: 19900n,
        stock: 30,
      },
    ],
    customers: [
      { name: "Test Customer B1", phone: "080-000-0011", providerUserId: "synthetic-user-b-1" },
      { name: "Test Customer B2", phone: "080-000-0012", providerUserId: "synthetic-user-b-2" },
    ],
    knowledge: {
      kind: "FAQ",
      title: "Shipping FAQ (synthetic B)",
      body: "Synthetic Store B ships Monday to Friday. Tracking codes are sent after dispatch.",
      chunks: [
        "Synthetic Store B ships Monday to Friday.",
        "Tracking codes are sent after dispatch by Synthetic Store B.",
      ],
    },
    topUpMinor: 50000n,
    reportTime: "20:00:00",
  },
];
