import { describe, expect, it, vi } from "vitest";

import { configForDisplay, waitForBrowserLogin } from "./authCommands";

describe("CLI configuration output", () => {
  it("removes the fallback token from display configuration", () => {
    expect(
      configForDisplay({ editor: "code", token: "bp_secret-token" }),
    ).toEqual({ editor: "code" });
  });
});

describe("browser login", () => {
  it.each([true, false])(
    "announces the URL before opening the browser (opened: %s)",
    async (opened) => {
      const announced = vi.fn();
      const manual = vi.fn();
      let callback: Promise<Response> | undefined;
      const login = await waitForBrowserLogin({
        baseUrl: "https://buffaloprojects.com",
        timeoutMs: 2_000,
        onLoginUrl: announced,
        onManualLoginUrl: manual,
        openBrowser: async (url) => {
          expect(announced).toHaveBeenCalledWith(url);
          const loginUrl = new URL(url);
          const callbackUrl = new URL(loginUrl.searchParams.get("callback")!);
          callbackUrl.searchParams.set(
            "state",
            loginUrl.searchParams.get("state")!,
          );
          callbackUrl.searchParams.set("code", `bpc_${"a".repeat(43)}`);
          callback = fetch(callbackUrl);
          return opened;
        },
      });
      expect((await callback)?.status).toBe(200);
      expect(login.loginUrl).toBe(announced.mock.calls[0]?.[0]);
      expect(manual).toHaveBeenCalledTimes(opened ? 0 : 1);
    },
  );
});
