import { describe, expect, it } from "vitest";
import {
  CliActionError,
  hostedActionError,
  notConnectedError,
} from "./cliOutput";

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
      "close the loop",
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
});
