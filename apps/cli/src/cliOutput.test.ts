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

  it("keeps missing-auth messaging independent of transport details", () => {
    const error = notConnectedError("https://buffaloprojects.com/");

    expect(error).toMatchObject({
      message: "Not connected to Buffalo Projects.",
      next: "Run `buffalo login` or set BUFFALO_TOKEN.",
      baseUrl: "buffaloprojects.com",
    });
  });
});
