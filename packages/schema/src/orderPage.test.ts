import { describe, expect, it } from "vitest";

import {
  contactKind,
  dollars,
  orderInputSchema,
  orderPageInputSchema,
  orderTotal,
} from "./orderPage";

const page = {
  title: "December candles",
  items: [{ name: "Beeswax pillar", price: 12.5 }],
  howToGet: "Pick up Saturday",
};

describe("orderPageInputSchema", () => {
  it("fills in what a maker leaves out", () => {
    expect(orderPageInputSchema.parse(page)).toEqual({
      title: "December candles",
      about: "",
      items: [
        { name: "Beeswax pillar", price: 12.5, note: "", soldOut: false },
      ],
      howToGet: "Pick up Saturday",
      lastDay: null,
      payNote: "",
      payUrl: null,
    });
  });

  it.each([
    "http://pay.example.com/ana",
    "javascript:alert(1)",
    "https://ana:secret@pay.example.com",
    "https://localhost/pay",
    "pay.example.com/ana",
  ])("refuses %s as a payment link", (payUrl) => {
    expect(orderPageInputSchema.safeParse({ ...page, payUrl }).success).toBe(
      false,
    );
  });

  it("refuses more than 30 items, half cents, negative prices and two items with one name", () => {
    const refused = [
      Array.from({ length: 31 }, (_, i) => ({ name: `Item ${i}`, price: 1 })),
      [{ name: "Candle", price: 1.005 }],
      [{ name: "Candle", price: -1 }],
      [
        { name: "Candle", price: 1 },
        { name: "candle", price: 2 },
      ],
      [],
    ];
    for (const items of refused) {
      expect(orderPageInputSchema.safeParse({ ...page, items }).success).toBe(
        false,
      );
    }
  });
});

describe("an order", () => {
  it("needs one way to reach the buyer, an email or a phone", () => {
    expect(contactKind(" sam@example.org ")).toBe("email");
    expect(contactKind("(716) 555-0134")).toBe("phone");
    expect(contactKind("+1 716.555.0134")).toBe("phone");
    expect(contactKind("555-0134")).toBeNull();
    expect(contactKind("ask Ana")).toBeNull();
    expect(contactKind("")).toBeNull();
  });

  it("refuses an item twice, nothing at all and a made-up total", () => {
    const line = { id: "a", name: "Candle", priceCents: 100, quantity: 1 };
    const order = {
      key: "k".repeat(32),
      items: [line],
      name: "Sam",
      contact: "sam@example.org",
    };
    expect(orderInputSchema.safeParse(order).success).toBe(true);
    for (const bad of [
      { ...order, items: [line, line] },
      { ...order, items: [] },
      { ...order, items: [{ ...line, quantity: 1.5 }] },
      { ...order, items: [{ ...line, quantity: 100 }] },
      { ...order, totalCents: 1 },
      { ...order, key: "short" },
    ]) {
      expect(orderInputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("adds up in cents", () => {
    const total = orderTotal([
      { priceCents: 1010, quantity: 3 },
      { priceCents: 20, quantity: 1 },
    ]);
    expect(dollars(total)).toBe("$30.50");
  });
});
