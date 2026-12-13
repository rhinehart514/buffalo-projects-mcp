import { describe, expect, it, vi } from "vitest";
import {
  CliActionError,
  hostedActionError,
  notConnectedError,
  usage,
} from "./cliOutput";
import { run } from "./index";

describe("CLI output and hosted error contract", () => {
  it("turns unauthorized hosted responses into a reconnect action", () => {
    const error = hostedActionError(
      { status: 401, headers: { get: () => null } },
      "read your record",
      "https://buffaloprojects.com/",
    );

    expect(error).toBeInstanceOf(CliActionError);
    expect(error.message).toBe("Not connected to Buffalo Projects.");
    expect(error.next).toContain("buffalo login");
    expect(error.baseUrl).toBe("buffaloprojects.com");
    expect(error.status).toBe(401);
  });

  it("keeps a refused act (403) apart from a bad login", () => {
    const error = hostedActionError(
      { status: 403, headers: { get: () => null } },
      "record a note",
      "https://buffaloprojects.com/",
    );

    expect(error.message).not.toBe("Not connected to Buffalo Projects.");
    expect(error.next).not.toContain("buffalo login");
  });

  it("points a wrong id at the list of ids", () => {
    const error = hostedActionError(
      { status: 404, headers: { get: () => null } },
      "read the brief",
      "https://buffaloprojects.com/",
    );

    expect(error.next).toContain("buffalo context");
  });

  it("keeps missing-auth messaging independent of transport details", () => {
    const error = notConnectedError("https://buffaloprojects.com/");

    expect(error).toMatchObject({
      message: "Not connected to Buffalo Projects.",
      next: "Run `buffalo login` or set BUFFALO_TOKEN.",
      baseUrl: "buffaloprojects.com",
    });
  });

  it("has no `buffalo work`: help leaves it out and the command is unknown", async () => {
    expect(usage()).not.toContain("buffalo work");
    const printed: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      printed.push(line);
    });
    try {
      await expect(run(["work", "--json"])).resolves.toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
    expect(JSON.parse(printed.join("\n"))).toMatchObject({
      ok: false,
      error: "Invalid Buffalo CLI command or arguments.",
      usage: expect.stringContaining("buffalo setup"),
    });
  });
});
