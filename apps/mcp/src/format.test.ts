import { describe, expect, it } from "vitest";

import { content } from "./format";

describe("MCP result formatting", () => {
  it("keeps an optional human summary ahead of structured JSON", () => {
    expect(content({ ok: true }, "Done")).toEqual({
      content: [
        { type: "text", text: "Done" },
        { type: "text", text: '{\n  "ok": true\n}' },
      ],
    });
  });
});
