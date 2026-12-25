import { describe, expect, it } from "vitest";

import { decodeHtmlEntities } from "./htmlEntities";
import {
  highestStage,
  onPlatform,
  pageAnswer,
  pageSignals,
} from "./pageCheck";

describe("pageSignals", () => {
  it("reads what the page itself says, decoded, and no price from a script", () => {
    expect(
      pageSignals(`
        <title> Women&#39;s   Kit </title>
        <meta content="Home &amp; away" name="description">
        <meta property="og:image" content="/og.png">
        <script>var p = "$999";</script>
        <p>Free $0</p><p>Kit $ 49.95</p>`),
    ).toEqual({
      title: "Women's Kit",
      description: "Home & away",
      picture: true,
      checkoutLinks: [],
      price: "$49.95",
    });
    expect(pageSignals("<html><body>Always free, $0</body></html>")).toEqual({
      title: null,
      description: null,
      picture: false,
      checkoutLinks: [],
      price: null,
    });
  });

  it("reads a checkout only when the whole host matches", () => {
    const page = `<a href="https://buy.stripe.com.attacker.example/fake">Pay</a>
<a href="https://shop.gumroad.com.evil.example/x">Buy</a>
<a href="https://maker.gumroad.com/l/zine">Zine</a>
<a href="https://buy.stripe.com">Stripe</a>`;
    expect(pageSignals(page).checkoutLinks).toEqual([
      "https://maker.gumroad.com/l/zine",
      "https://buy.stripe.com",
    ]);
  });

  it("finds each payment address once, and none that only starts like one", () => {
    expect(
      pageSignals(`
        <a href="https://buy.stripe.com/abc">Buy</a>
        <a href="https://buy.stripe.com/abc">Buy again</a>
        <a href="https://kiln.myshopify.com/cart">Shop</a>
        <a href="https://www.etsy.com/shop/kiln">Etsy</a>
        <a href="https://buy.stripe.com.example.net/abc">Not Stripe</a>`)
        .checkoutLinks,
    ).toEqual([
      "https://buy.stripe.com/abc",
      "https://kiln.myshopify.com/cart",
      "https://www.etsy.com/shop/kiln",
    ]);
  });
});

describe("the rules a check follows", () => {
  it("tells a wall from an error", () => {
    expect([null, 200, 301, 401, 403, 429, 404, 503].map(pageAnswer)).toEqual([
      "none",
      "answers",
      "answers",
      "wall",
      "wall",
      "wall",
      "error",
      "error",
    ]);
  });

  it("knows a page on someone else's platform", () => {
    expect(onPlatform(new URL("https://www.youtube.com/@kiln"))).toBe(true);
    expect(onPlatform(new URL("https://kiln.substack.com"))).toBe(true);
    expect(onPlatform(new URL("https://notyoutube.com"))).toBe(false);
  });

  it("stands on the highest stage with proof", () => {
    expect(
      highestStage({ building: "4 commits", live: "answered" }, "a name"),
    ).toEqual({ stage: "live", proof: "answered" });
    expect(highestStage({ live: null }, "a name")).toEqual({
      stage: "idea",
      proof: "a name",
    });
  });

  it("leaves an entity it doesn't know as written", () => {
    expect(decodeHtmlEntities("&#x26; &copy; &#0;&nbsp;&lt;")).toBe(
      "& &copy; &#0; <",
    );
  });
});
