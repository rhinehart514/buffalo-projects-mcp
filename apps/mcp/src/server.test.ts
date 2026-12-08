import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { createBuffaloMcpServer } from "./server.js";

async function listedTools(localTools: boolean) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createBuffaloMcpServer({ localTools });
  const client = new Client({ name: "tool-contract-test", version: "0.0.0" });
  try {
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    return (await client.listTools()).tools;
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

describe("MCP tools/list contract", () => {
  it("publishes the expected local tools with descriptions and schemas", async () => {
    const tools = await listedTools(true);
    expect(tools.map((tool) => tool.name)).toEqual([
      "buffalo.auth_status",
      "buffalo.draft_project",
      "buffalo.suggest_evidence",
      "buffalo.list_projects",
      "buffalo.get_project",
      "buffalo.scan_repo",
      "buffalo.find_projects",
      "buffalo.preview_project_writes",
      "buffalo.build_resume_brief",
      "buffalo.build_evidence_graph",
      "buffalo.ignore_projects",
      "buffalo.add_projects",
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }
    expect(
      tools.find((tool) => tool.name === "buffalo.add_projects")?.annotations,
    ).toMatchObject({ readOnlyHint: false });
    expect(
      tools.find((tool) => tool.name === "buffalo.list_projects")?.annotations,
    ).toMatchObject({ readOnlyHint: true });
  });

  it("excludes host filesystem tools from the HTTP-mode server", async () => {
    const tools = await listedTools(false);
    const names = tools.map((tool) => tool.name);
    expect(names).not.toContain("buffalo.scan_repo");
    expect(names).not.toContain("buffalo.find_projects");
    expect(names).not.toContain("buffalo.build_resume_brief");
    expect(names).not.toContain("buffalo.build_evidence_graph");
    expect(names).toContain("buffalo.list_projects");
    expect(names).toContain("buffalo.add_projects");
  });
});
