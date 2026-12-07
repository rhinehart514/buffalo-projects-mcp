import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseOptions } from "./cliOptions";
import {
  fileBriefVersion,
  recordBriefCommand,
  recordBriefFile,
} from "./recordBrief";

describe("the record brief file", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("says which version it holds and keeps secrets out", () => {
    const text = recordBriefFile(
      "# Kiln\n\nkey: token=sk-abcdefghijklmnopqrstuv",
      4,
      new Date("2026-12-07T12:00:00Z"),
    );
    expect(fileBriefVersion(text)).toBe(4);
    expect(text).toContain("edit it on the project page");
    expect(text).not.toContain("sk-abcdefghijklmnopqrstuv");
  });

  it("writes the brief an agent's key reads into .buffalo/context.md", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const dir = await mkdtemp(join(tmpdir(), "bp-brief-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/projects/p1/brief");
        expect(new URL(request.url).searchParams.get("format")).toBe("md");
        return new Response(
          "# Kiln\n\n## What you may touch\n- Money: Ask first.",
          {
            headers: { "x-buffalo-brief": "12" },
          },
        );
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const code = await recordBriefCommand(
      [],
      parseOptions([]),
      {
        baseUrl: "https://buffaloprojects.com",
        token: "bpk_koda01.secretsecretsecretsecret",
      },
      "p1",
    );
    expect(code).toBe(0);
    const written = await readFile(join(dir, ".buffalo/context.md"), "utf8");
    expect(fileBriefVersion(written)).toBe(12);
    expect(written).toContain("Money: Ask first.");
  });
});
