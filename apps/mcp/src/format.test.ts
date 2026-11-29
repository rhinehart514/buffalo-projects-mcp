import { describe, expect, it } from "vitest";

import { content, resourceContents } from "./format";

describe("MCP result formatting", () => {
  it("keeps an optional human summary ahead of structured JSON", () => {
    expect(content({ ok: true }, "Done")).toEqual({
      content: [
        { type: "text", text: "Done" },
        { type: "text", text: '{\n  "ok": true\n}' },
      ],
    });
  });

  it("serializes resources with the MCP JSON mime type", () => {
    expect(resourceContents("buffalo://test", { count: 2 })).toEqual({
      contents: [
        {
          uri: "buffalo://test",
          mimeType: "application/json",
          text: '{\n  "count": 2\n}',
        },
      ],
    });
  });

});
