import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseOptions } from "./cliOptions";
import { recordBriefCommand, recordBriefFile } from "./recordBrief";

describe("the project notes file", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("says when it was written and keeps secrets out", () => {
    const text = recordBriefFile(
      "# Kiln\n\nkey: token=sk-abcdefghijklmnopqrstuv",
      new Date("2026-12-07T12:00:00Z"),
    );
    expect(text).toContain("2026-12-07T12:00:00.000Z");
    expect(text).toContain("edit them on the project page");
    expect(text).not.toContain("sk-abcdefghijklmnopqrstuv");
  });

  it("writes the notes an agent's key reads into .buffalo/context.md, sending no brief version", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const dir = await mkdtemp(join(tmpdir(), "bp-brief-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        expect(new URL(request.url).pathname).toBe("/api/projects/p1/brief");
        expect(new URL(request.url).searchParams.get("format")).toBe("md");
        expect(request.headers.get("x-buffalo-brief")).toBeNull();
        return new Response(
          "# Kiln\n\n## Notes\n- Pilot with two bakeries.\n\n## What moves Stage next\n- A paying customer.",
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
    expect(written).toMatch(/^<!-- buffalo notes · /u);
    expect(written).toContain("Pilot with two bakeries.");
    expect(written).toContain("A paying customer.");
  });
});
