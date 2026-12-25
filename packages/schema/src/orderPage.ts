import { z } from "zod";

/*
 * An order page: what someone in Buffalo makes, at the prices they typed, on
 * a private link they send. Buffalo Projects never takes money: how to pay is
 * the maker's own words and their own link. Prices are typed in dollars and
 * kept in cents, so a total never drifts.
 */

export const ORDER_LIMITS = {
  items: 30,
  title: 100,
  about: 600,
  name: 80,
  note: 160,
  howToGet: 600,
  payNote: 300,
  payUrl: 500,
  /** Dollars, for one of an item. */
  price: 10_000,
  /** Of one item, in one order. */
  quantity: 99,
  buyerName: 80,
  contact: 120,
  buyerNote: 500,
} as const;

/** 32 url-safe characters; nobody finds a page or an order by guessing one. */
export const orderTokenSchema = z
  .string()
  .regex(/^[\w-]{32}$/u, "This link isn’t open");

const lines = (max: number) => z.string().trim().max(max);
const word = (max: number, missing: string) => lines(max).min(1, missing);
const cents = z.number().int().min(0);

/** The maker's own payment page. The page shows the host it goes to. */
const payUrlSchema = lines(ORDER_LIMITS.payUrl).refine((value) => {
  if (!URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    url.hostname.includes(".")
  );
}, "The payment link has to start with https://");

export const orderItemInputSchema = z
  .object({
    /** Kept from the last read, so a renamed item stays the same item. */
    id: z
      .string()
      .regex(/^[\w-]{1,40}$/u)
      .optional(),
    name: word(ORDER_LIMITS.name, "Name every item"),
    price: z
      .number("Give every item a price")
      .min(0, "A price can’t be below zero")
      .max(ORDER_LIMITS.price, "A price can be $10,000 at most")
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
        "A price is dollars and cents",
      ),
    note: lines(ORDER_LIMITS.note).default(""),
    soldOut: z.boolean().default(false),
  })
  .strict();

/** What the maker writes. An agent sends the same, and it stays a draft. */
export const orderPageInputSchema = z
  .object({
    title: word(ORDER_LIMITS.title, "Give the page a title"),
    about: lines(ORDER_LIMITS.about).default(""),
    items: z
      .array(orderItemInputSchema)
      .min(1, "Add something people can order")
      .max(ORDER_LIMITS.items, "An order page holds up to 30 items")
      .refine(
        (items) =>
          new Set(items.map((item) => item.name.toLowerCase())).size ===
          items.length,
        "Two items have the same name",
      )
      .refine((items) => {
        const ids = items.flatMap((item) => item.id ?? []);
        return new Set(ids).size === ids.length;
      }, "Two items have the same id"),
    /** How people get it, in the maker's words: a spot, a day, a delivery. */
    howToGet: word(ORDER_LIMITS.howToGet, "Say how people get it"),
    /** The last day to order, on Buffalo's calendar. */
    lastDay: z.iso.date().nullable().default(null),
    payNote: lines(ORDER_LIMITS.payNote).default(""),
    payUrl: payUrlSchema.nullable().default(null),
  })
  .strict();
export type OrderPageInput = z.input<typeof orderPageInputSchema>;

export const orderItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  priceCents: cents,
  note: z.string(),
  soldOut: z.boolean(),
});
export type OrderItem = z.infer<typeof orderItemSchema>;

/** An order page as it is kept and shown. */
export const orderPageContentSchema = z.object({
  title: z.string(),
  about: z.string(),
  items: z.array(orderItemSchema),
  howToGet: z.string(),
  lastDay: z.iso.date().nullable(),
  payNote: z.string(),
  payUrl: z.string().nullable(),
});
export type OrderPageContent = z.infer<typeof orderPageContentSchema>;

/** What an owner does with the page. Opening carries what they are looking at. */
export const orderPageMoveSchema = z.discriminatedUnion("move", [
  z.object({ move: z.literal("open"), page: orderPageInputSchema }).strict(),
  z.object({ move: z.literal("close") }).strict(),
  z.object({ move: z.literal("new-link") }).strict(),
]);
export type OrderPageMove = z.input<typeof orderPageMoveSchema>;

export const ORDER_STATES = [
  "new",
  "accepted",
  "ready",
  "done",
  "turned-down",
  "cancelled",
] as const;
export type OrderState = (typeof ORDER_STATES)[number];
export const orderStateSchema = z.enum(ORDER_STATES);

export const ORDER_STATE_WORDS: Readonly<Record<OrderState, string>> = {
  new: "New",
  accepted: "Accepted",
  ready: "Ready",
  done: "Done",
  "turned-down": "Turned down",
  cancelled: "Cancelled",
};

/** Over: nothing more happens, and it is deleted 60 days later. */
export function orderIsOver(state: OrderState): boolean {
  return state === "done" || state === "turned-down" || state === "cancelled";
}

/** What the people on the project mark. Cancelling is the buyer's. */
export const orderMarkSchema = z
  .object({ state: orderStateSchema.exclude(["cancelled"]) })
  .strict();

const EMAIL = z.email();

/** One way to reach the buyer: an email address or a phone number. */
export function contactKind(value: string): "email" | "phone" | null {
  const typed = value.trim();
  if (EMAIL.safeParse(typed).success) {
    return "email";
  }
  const digits = typed.replaceAll(/\D/gu, "").length;
  return /^\+?[\d\s().-]+$/u.test(typed) && digits >= 10 && digits <= 15
    ? "phone"
    : null;
}

/** What a buyer sends, with each item as they saw it. */
export const orderInputSchema = z
  .object({
    /** Made in the buyer's browser: opens this order, and stops a second copy. */
    key: orderTokenSchema,
    items: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            name: z.string().max(ORDER_LIMITS.name),
            priceCents: cents,
            quantity: z.number().int().min(1).max(ORDER_LIMITS.quantity),
          })
          .strict(),
      )
      .min(1, "Pick something to order")
      .max(ORDER_LIMITS.items)
      .refine(
        (items) => new Set(items.map((item) => item.id)).size === items.length,
        "Each item once",
      ),
    name: lines(ORDER_LIMITS.buyerName).min(1, "Add your name"),
    contact: lines(ORDER_LIMITS.contact).refine(
      (value) => contactKind(value) !== null,
      "Add an email address or a phone number",
    ),
    note: lines(ORDER_LIMITS.buyerNote).default(""),
    /** A box people never see; anything in it came from a bot. */
    website: z.string().max(500).optional().default(""),
  })
  .strict();
export type OrderInput = z.input<typeof orderInputSchema>;

export interface OrderedItem {
  readonly name: string;
  /** The price when it was ordered. */
  readonly priceCents: number;
  readonly quantity: number;
}

export function orderTotal(
  items: readonly Pick<OrderedItem, "priceCents" | "quantity">[],
): number {
  return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
}

const DOLLARS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** "$12.50" */
export function dollars(amount: number): string {
  return DOLLARS.format(amount / 100);
}
