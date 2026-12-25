import { describe, expect, it } from "vitest";

import { decodeHtmlEntities } from "./htmlEntities.js";

describe("decodeHtmlEntities", () => {
  it("decodes numeric and common named entities once", () => {
    expect(decodeHtmlEntities("Women&#39;s Hockey")).toBe("Women's Hockey");
    expect(decodeHtmlEntities("Science &amp; Math")).toBe("Science & Math");
    expect(decodeHtmlEntities("a&#x2F;b&#47;c")).toBe("a/b/c");
    expect(decodeHtmlEntities("&lt;b&gt;&quot;x&quot;&apos;")).toBe(`<b>"x"'`);
    expect(decodeHtmlEntities("one&nbsp;two")).toBe("one two");
    expect(decodeHtmlEntities("&amp;amp;")).toBe("&amp;");
  });

  it("leaves unknown names and impossible codes as written", () => {
    expect(decodeHtmlEntities("&copy; &#0; &#x110000;")).toBe(
      "&copy; &#0; &#x110000;",
    );
  });
});
