import { boundedFetch } from "@buffalo/project-client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import type { BuffaloConfig, CliOptions } from "./cliOptions.js";
import { serializeConfigToml } from "./cliOptions.js";
import { createHttpProjectReadRepository } from "@buffalo/project-client";
import {
  CliActionError,
  displayUrl,
  loginRequiredMessage,
  ok,
  printJsonOr,
  printJson,
  printUsageError,
} from "./cliOutput.js";
import {
  configPath,
  loginBaseUrl,
  readAuthState,
  readAuthToken,
  readConfig,
  writeConfig,
  writeKeychainToken,
} from "./cliWorkspace.js";

const execFileAsync = promisify(execFile);

const CLI_LOGIN_REQUEST_TIMEOUT_MS = 15_000;

function isCliAuthorizationCode(value: string | null): value is string {
  return Boolean(value && /^bpc_[A-Za-z0-9_-]{43}$/.test(value));
}

function isCliCodeVerifier(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}

interface CliLoginResponse {
  apiKey?: string;
  error?: string;
}

function isCliLoginResponse(value: unknown): value is CliLoginResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  // SAFETY: this guard reads only the optional fields owned by the exchange response contract.
  const candidate = value as {
    apiKey?: unknown;
    error?: unknown;
  };
  return (
    (candidate.apiKey === undefined || typeof candidate.apiKey === "string") &&
    (candidate.error === undefined || typeof candidate.error === "string")
  );
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function configForDisplay(
  config: BuffaloConfig,
): Omit<BuffaloConfig, "token"> {
  const { token: _token, ...safeConfig } = config;
  return safeConfig;
}

function cliLoginUrl(
  baseUrl: string,
  callbackUrl: string,
  state: string,
  codeChallenge: string,
): string {
  const url = new URL("/cli/login", baseUrl);
  url.searchParams.set("callback", callbackUrl);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  return url.toString();
}

async function openBrowser(url: string): Promise<boolean> {
  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    await execFileAsync(command, args);
    return true;
  } catch {
    return false;
  }
}

export async function waitForBrowserLogin(options: {
  baseUrl: string;
  timeoutMs?: number;
  onLoginUrl?: (url: string) => void;
  onManualLoginUrl?: (url: string) => void;
  openBrowser?: (url: string) => Promise<boolean>;
}): Promise<{
  authorizationCode: string;
  codeVerifier: string;
  callbackUrl: string;
  loginUrl: string;
  state: string;
}> {
  const state = randomUUID();
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = pkceChallenge(codeVerifier);
  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;

  return await new Promise((resolvePromise, reject) => {
    const server = createServer((request, response) => {
      const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");

      if (request.method !== "GET" || requestUrl.pathname !== "/callback") {
        response.writeHead(404, { "content-type": "text/plain" });
        response.end("Not found");
        return;
      }

      const returnedState = requestUrl.searchParams.get("state");
      const authorizationCode = requestUrl.searchParams.get("code");
      const error = requestUrl.searchParams.get("error");

      if (returnedState !== state) {
        response.writeHead(400, { "content-type": "text/html" });
        response.end(
          "<h1>Buffalo login failed</h1><p>The login state did not match.</p>",
        );
        reject(
          new Error("Login failed because the callback state did not match."),
        );
        server.close();
        return;
      }

      if (error || !isCliAuthorizationCode(authorizationCode)) {
        response.writeHead(400, { "content-type": "text/html" });
        response.end(
          "<h1>Buffalo login failed</h1><p>Return to the terminal and try again.</p>",
        );
        reject(new Error(error ?? "Login callback did not include a token."));
        server.close();
        return;
      }

      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        "<h1>Buffalo CLI is connected.</h1><p>You can close this tab.</p>",
      );
      resolvePromise({
        authorizationCode,
        codeVerifier,
        callbackUrl: `http://127.0.0.1:${addressPort(server)}/callback`,
        loginUrl: cliLoginUrl(
          options.baseUrl,
          `http://127.0.0.1:${addressPort(server)}/callback`,
          state,
          codeChallenge,
        ),
        state,
      });
      server.close();
    });

    const timer = setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for browser login."));
    }, timeoutMs);

    server.once("close", () => clearTimeout(timer));
    server.once("error", reject);
    server.listen(0, "127.0.0.1", async () => {
      const callbackUrl = `http://127.0.0.1:${addressPort(server)}/callback`;
      const loginUrl = cliLoginUrl(
        options.baseUrl,
        callbackUrl,
        state,
        codeChallenge,
      );
      options.onLoginUrl?.(loginUrl);
      if (!(await (options.openBrowser ?? openBrowser)(loginUrl))) {
        options.onManualLoginUrl?.(loginUrl);
      }
    });
  });
}

function responseField(
  value: CliLoginResponse | null,
  key: "apiKey" | "error",
): string | null {
  return value?.[key] ?? null;
}

async function exchangeBrowserLogin(options: {
  baseUrl: string;
  authorizationCode: string;
  codeVerifier: string;
  callbackUrl: string;
  state: string;
}): Promise<string> {
  if (!isCliCodeVerifier(options.codeVerifier)) {
    throw new Error("The browser login verifier was invalid.");
  }

  try {
    const response = await boundedFetch(
      new URL("/api/builder/api-key/exchange", options.baseUrl),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: options.authorizationCode,
          codeVerifier: options.codeVerifier,
          redirectUri: options.callbackUrl,
          state: options.state,
        }),
      },
      { timeoutMs: CLI_LOGIN_REQUEST_TIMEOUT_MS },
    );
    const rawData: unknown = await response.json().catch(() => null);
    const data = isCliLoginResponse(rawData) ? rawData : null;
    if (!response.ok) {
      throw new Error(
        responseField(data, "error") ??
          "Could not exchange the browser login authorization.",
      );
    }

    const token = responseField(data, "apiKey");
    if (!token || !/^bp_[a-f0-9]{32}$/.test(token)) {
      throw new Error("Browser login did not return a CLI token.");
    }
    return token;
  } catch (error) {
    if (
      error instanceof DOMException &&
      ["AbortError", "TimeoutError"].includes(error.name)
    ) {
      throw new Error("Timed out exchanging the browser login authorization.");
    }
    throw error;
  }
}

function isAddressInfo(
  address: AddressInfo | string | null,
): address is AddressInfo {
  return address !== null && typeof address === "object";
}

function addressPort(server: ReturnType<typeof createServer>): number {
  const address = server.address();
  if (!isAddressInfo(address)) {
    throw new Error("Login callback server did not start.");
  }
  return address.port;
}

function coerceConfigValue(key: string, value: string): Partial<BuffaloConfig> {
  if (key === "defaultVisibility") {
    if (!["private", "link", "public"].includes(value)) {
      throw new Error("defaultVisibility must be private, link, or public.");
    }
    return { defaultVisibility: value as BuffaloConfig["defaultVisibility"] };
  }
  if (key === "commitVisibility") {
    if (value !== "private" && value !== "public") {
      throw new Error("commitVisibility must be private or public.");
    }
    return { commitVisibility: value };
  }
  if (key === "editor") {
    return { editor: value };
  }
  if (key === "syncBaseUrl") {
    try {
      new URL(value);
    } catch {
      throw new Error("syncBaseUrl must be an absolute URL.");
    }
    return { syncBaseUrl: value };
  }
  throw new Error(
    "Supported config keys: defaultVisibility, commitVisibility, editor, syncBaseUrl.",
  );
}

export async function configCommand(
  args: string[],
  options: CliOptions,
): Promise<number> {
  const [action, key, ...valueParts] = args;
  const config = await readConfig();

  if (!action) {
    const result = {
      ok: true,
      path: configPath(),
      config: configForDisplay(config),
    };
    printJsonOr(options, result, () =>
      console.log(serializeConfigToml(configForDisplay(config)).trim()),
    );
    return 0;
  }

  if (action === "get" && key) {
    if (key === "token") {
      const result = {
        ok: false,
        key,
        error:
          "The CLI token is managed by buffalo login and cannot be displayed.",
      };
      printJsonOr(options, result, () => console.error(result.error));
      return 1;
    }

    const value = config[key as keyof BuffaloConfig];
    const result = { ok: value !== undefined, key, value };
    printJsonOr(options, result, () => console.log(value ?? ""));
    return value === undefined ? 1 : 0;
  }

  if (action === "set" && key && valueParts.length) {
    const nextConfig = {
      ...config,
      ...coerceConfigValue(key, valueParts.join(" ")),
    };
    await writeConfig(nextConfig);
    const result = {
      ok: true,
      changed: true,
      path: configPath(),
      config: configForDisplay(nextConfig),
    };
    printJsonOr(options, result, () => console.log(`Updated ${key}`));
    return 0;
  }

  printUsageError(options);
  return 1;
}

/** A login that didn't finish, with the way to finish it. */
function loginFailed(reason: string, baseUrl: string): CliActionError {
  const host = baseUrl.replace(/\/+$/u, "");
  return new CliActionError({
    error: `Login didn't finish: ${reason}`,
    next: `Run \`buffalo login\` again and finish signing in within five minutes. No browser on this machine? Make a key at ${host}/app/settings#agents and run \`BUFFALO_TOKEN=bp_... buffalo login\` to store it.`,
    baseUrl: displayUrl(baseUrl),
  });
}

export async function loginCommand(options: CliOptions): Promise<number> {
  const envToken = process.env["BUFFALO_TOKEN"];
  const config = await readConfig();
  const baseUrl = loginBaseUrl(options, config);

  if (!envToken) {
    const existingToken = await readAuthToken(config);
    if (existingToken) {
      const result = {
        ok: true,
        changed: false,
        authState: "authenticated",
        storage: "existing-token",
        baseUrl,
        message: "Already logged in.",
      };
      printJsonOr(options, result, () => ok("already connected"));
      return 0;
    }
  }

  let token = envToken;
  let callbackUrl: string | null = null;
  let loginUrl: string | null = null;

  if (!token) {
    try {
      const login = await waitForBrowserLogin({
        baseUrl,
        onLoginUrl: options.json
          ? (url) =>
              printJson({ ok: true, authState: "pending", loginUrl: url })
          : undefined,
        onManualLoginUrl: options.json
          ? undefined
          : (url) => console.log(`Open this URL to finish login:\n${url}`),
      });
      token = await exchangeBrowserLogin({
        baseUrl,
        authorizationCode: login.authorizationCode,
        codeVerifier: login.codeVerifier,
        callbackUrl: login.callbackUrl,
        state: login.state,
      });
      callbackUrl = login.callbackUrl;
      loginUrl = login.loginUrl;
    } catch (error) {
      throw loginFailed(
        error instanceof Error ? error.message : "Login failed.",
        baseUrl,
      );
    }
  }

  const storedInKeychain = await writeKeychainToken(token);
  if (!storedInKeychain) {
    await writeConfig({ ...config, token });
  }

  const result = {
    ok: true,
    changed: true,
    authState: "authenticated",
    storage: storedInKeychain ? "os-keychain" : "config-fallback",
    baseUrl,
    callbackUrl,
    loginUrl,
    message: envToken
      ? storedInKeychain
        ? "Stored BUFFALO_TOKEN in the OS keychain."
        : "Stored BUFFALO_TOKEN in local CLI config because the OS keychain was unavailable."
      : "Logged in through the browser.",
  };
  printJsonOr(options, result, () =>
    ok("connected", [
      "next: buffalo check, then buffalo setup in your project's folder",
    ]),
  );
  return 0;
}

export async function authCommand(options: CliOptions): Promise<number> {
  const config = await readConfig();
  const baseUrl = loginBaseUrl(options, config).replace(/\/+$/g, "");
  const auth = await readAuthState(config);

  if (!auth.token) {
    const result = {
      ok: false,
      authenticated: false,
      baseUrl,
      tokenSource: auth.source,
      next: "Run `buffalo login` to connect this machine, or set BUFFALO_TOKEN for CI/MCP.",
    };
    if (options.json) {
      printJson(result);
    } else {
      console.error(
        `${loginRequiredMessage()}\nAccount page: ${baseUrl}/app/settings`,
      );
    }
    return 1;
  }

  try {
    const projects = await createHttpProjectReadRepository({
      baseUrl,
      token: auth.token,
    }).list();
    const result = {
      ok: true,
      authenticated: true,
      baseUrl,
      tokenSource: auth.source,
      visibleProjectCount: projects.length,
      next: 'Link this folder with `buffalo setup`, then log work with `buffalo log "what you shipped"`.',
    };
    printJsonOr(options, result, () =>
      ok("connected", [
        `account: ${displayUrl(baseUrl)}`,
        `projects visible: ${projects.length}`,
        'next: buffalo log "what you shipped"',
      ]),
    );
    return 0;
  } catch (error) {
    const result = {
      ok: false,
      authenticated: false,
      baseUrl,
      tokenSource: auth.source,
      error: error instanceof Error ? error.message : "Auth check failed.",
      next: "Run `buffalo login` again, or create a fresh API key in Buffalo Projects settings.",
    };
    if (options.json) {
      printJson(result);
    } else {
      console.error(
        [
          "Buffalo found a token, but the hosted account check failed.",
          result.error,
          "Try: buffalo login",
          `Settings: ${baseUrl}/app/settings`,
        ].join("\n"),
      );
    }
    return 1;
  }
}
