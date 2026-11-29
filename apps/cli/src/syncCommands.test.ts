import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseOptions } from "./cliOptions";
import { pushProject } from "./syncCommands";

describe.sequential("pushProject hosted first push", () => {
  const originalCwd = process.cwd();
  const originalConfigHome = process.env["BUFFALO_CONFIG_HOME"];
  const originalToken = process.env["BUFFALO_TOKEN"];
  let root = "";
  let server: ReturnType<typeof createServer> | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "buffalo-cli-first-push-"));
    process.chdir(root);
    process.env["BUFFALO_CONFIG_HOME"] = root;
    delete process.env["BUFFALO_TOKEN"];
    await mkdir(join(root, "buffalo"), { recursive: true });
    await writeFile(join(root, "buffalo", "config.toml"), "");
    await writeFile(join(root, "project.md"), "# First hosted project\n\nA project pushed from the CLI.\n");
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server?.close((error) => (error ? reject(error) : resolve()));
      });
      server = undefined;
    }
    process.chdir(originalCwd);
    if (originalConfigHome === undefined) delete process.env["BUFFALO_CONFIG_HOME"];
    else process.env["BUFFALO_CONFIG_HOME"] = originalConfigHome;
    if (originalToken === undefined) delete process.env["BUFFALO_TOKEN"];
    else process.env["BUFFALO_TOKEN"] = originalToken;
    await rm(root, { recursive: true, force: true });
  });

  it("creates once, syncs through the returned ID, and persists that ID", async () => {
    const serverProjectId = "hosted-project-from-server";
    const methodsAndUrls: Array<{ method: string; url: string }> = [];
    let idempotencyKey: string | undefined;
    let createBody = "";
    let writeBody = "";
    server = createServer(async (request, response) => {
      await handleRequest(request, response);
    });

    async function handleRequest(request: IncomingMessage, response: ServerResponse) {
      const url = request.url ?? "/";
      methodsAndUrls.push({ method: request.method ?? "", url });
      if (request.method === "POST" && url === "/api/builder/projects") {
        const keyHeader = request.headers["idempotency-key"];
        idempotencyKey = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
        createBody = await readBody(request);
        response.writeHead(201, { "content-type": "application/json" });
        response.end(JSON.stringify({
          project: {
            id: serverProjectId,
            builderId: "builder-1",
            title: "First hosted project",
            description: "A project pushed from the CLI.",
            privacy: "private",
            createdAt: "2026-01-01T00:00:00.000Z",
            lastActiveAt: "2026-01-01T00:00:00.000Z",
          },
        }));
        return;
      }

      if (url === `/api/buffalo/projects/${serverProjectId}/project-md` && request.method === "GET") {
        response.writeHead(404);
        response.end();
        return;
      }

      if (url === `/api/buffalo/projects/${serverProjectId}/project-md` && request.method === "PUT") {
        writeBody = await readBody(request);
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({
          markdown: "# First hosted project\n\nA project pushed from the CLI.\n",
          hash: "server-markdown-hash",
          url: `https://buffaloprojects.com/b/${serverProjectId}`,
        }));
        return;
      }

      response.writeHead(404);
      response.end();
    }

    await new Promise<void>((resolve, reject) => {
      server?.once("error", reject);
      server?.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!isAddressInfo(address)) throw new Error("Test server did not bind a TCP port.");
    await writeFile(join(root, "buffalo", "config.toml"), `syncBaseUrl = "http://127.0.0.1:${address.port}"\n`);

    await expect(pushProject(parseOptions(["--json"]))).resolves.toBe(0);

    const endpoint = `/api/buffalo/projects/${serverProjectId}/project-md`;
    expect(methodsAndUrls).toEqual([
      { method: "POST", url: "/api/builder/projects" },
      { method: "GET", url: endpoint },
      { method: "PUT", url: endpoint },
    ]);
    expect(idempotencyKey).toMatch(/^mcp:[a-f0-9]{64}$/);
    expect(createBody).toContain('"title":"First hosted project"');
    expect(writeBody).toContain(JSON.stringify("# First hosted project\n\nA project pushed from the CLI.\n"));
    const stateJson = await readFile(join(root, ".buffalo", "state.json"), "utf8");
    expect(stateJson).toContain(`"projectId": "${serverProjectId}"`);
  });
});

function isAddressInfo(value: unknown): value is AddressInfo {
  return value instanceof Object && "port" in value;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
