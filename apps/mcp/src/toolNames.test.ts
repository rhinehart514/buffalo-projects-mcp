import { readdirSync, readFileSync } from "node:fs";

import { agentToolNameSchema } from "@buffalo/schema";
import { describe, expect, it } from "vitest";

const HERE = new URL(".", import.meta.url);

/** An address or a file, not a call. */
const NOT_TOOLS = ["buffalo.test"];

describe("tool names agents are told to call", () => {
  it("are all real tools", () => {
    const real = new Set<string>([
      ...agentToolNameSchema.options,
      ...NOT_TOOLS,
    ]);
    const said = readdirSync(HERE, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.includes(".test."))
      .flatMap((file) =>
        [
          ...readFileSync(new URL(file, HERE), "utf8").matchAll(
            /\bbuffalo\.[a-z_]+/gu,
          ),
        ].map(([name]) => ({ file, name })),
      );
    expect(said.length).toBeGreaterThan(50);
    expect(said.filter(({ name }) => !real.has(name))).toEqual([]);
  });
});
