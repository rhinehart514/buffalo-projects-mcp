import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  buffaloPrompts,
  buffaloTools,
  createBuffaloMcpServer,
  profileCardResourceUri,
  readBuffaloResource,
} from "./index.js";
import { runHttpServer } from "./http.js";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

type SmokePayloadValue = string | number | boolean | null | string[];
type SmokePayload = { [key: string]: SmokePayloadValue | undefined };

function isSmokePayload(value: unknown): value is SmokePayload {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isAddressInfo(
  address: AddressInfo | string | null,
): address is AddressInfo {
  return address !== null && typeof address === "object";
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

const draft = buffaloTools["buffalo.draft_project"].handler({
  description:
    "I built a campus lab inventory tracker with a demo at https://github.com/example/lab-inventory.",
  templateType: "engineering",
  context: "The repo includes screenshots and a working prototype.",
});

assert(
  draft.project.templateType === "engineering",
  "draft_project kept template type",
);
assert(
  draft.markdown.includes("# I built a campus lab inventory tracker"),
  "draft_project returned markdown",
);

const suggestions = buffaloTools["buffalo.suggest_evidence"].handler({
  markdown: draft.markdown,
  context:
    "The latest demo is at https://loom.com/share/buffalo-demo and the repo has a merged pull request.",
});

assert(
  suggestions.some((item) => item.source.includes("loom.com")),
  "suggest_evidence found context URL",
);
const milestone = buffaloTools["buffalo.preview_work_entry"].handler({
  markdown: draft.markdown,
  title: "Shipped prototype",
  date: "2026-05-17",
});
assert(
  milestone.markdown.includes("Shipped prototype"),
  "preview_work_entry returned edited markdown",
);

const scan = await buffaloTools["buffalo.scan_repo"].handler({
  cwd: process.cwd(),
});
assert(scan.candidates.length >= 1, "scan_repo found at least one candidate");
assert(
  scan.candidates.every((c) => c.key.length > 0),
  "scan_repo candidates have stable keys",
);
const inventory = await buffaloTools["buffalo.find_projects"].handler({
  roots: [process.cwd()],
  maxCandidates: 10,
});
assert(
  inventory.candidates.length >= 1,
  "find_projects found at least one candidate",
);
assert(
  inventory.approval.scannedRoots.length >= 1,
  "find_projects records approved roots",
);
assert(
  inventory.preview.willNotSend.includes("file contents"),
  "find_projects returns a privacy preview",
);
assert(
  inventory.candidates.some((candidate) => candidate.resumeSummary),
  "find_projects returns resume-style summaries",
);
const preview = buffaloTools["buffalo.preview_project_writes"].handler({
  projects: [inventory.candidates[0]!.addProjectInput],
});
assert(preview.count === 1, "preview_project_writes counts projects");
assert(
  preview.willNotSend.includes("absolute local filesystem paths"),
  "preview_project_writes redacts local paths",
);
const resumeBrief = await buffaloTools["buffalo.build_resume_brief"].handler({
  roots: [process.cwd()],
  maxCandidates: 10,
  audience: "recruiter",
});
assert(
  resumeBrief.projectHighlights.length >= 1,
  "build_resume_brief returns project highlights",
);
assert(
  resumeBrief.privacy.readPolicy.includes("raw source files"),
  "build_resume_brief returns privacy policy",
);
assert(
  resumeBrief.capabilityBoundary.currentState.includes("owner-controlled"),
  "build_resume_brief states the account authority boundary",
);
const evidenceGraph = await buffaloTools[
  "buffalo.build_evidence_graph"
].handler({
  roots: [process.cwd()],
  maxCandidates: 10,
});
assert(
  evidenceGraph.summary.projectCount >= 1,
  "build_evidence_graph returns projects",
);
assert(
  evidenceGraph.summary.evidenceCount >= 1,
  "build_evidence_graph returns evidence",
);
assert(
  evidenceGraph.capabilityBoundary.currentState.includes("owner-controlled"),
  "build_evidence_graph states the account authority boundary",
);
const unauthenticatedStatus = await buffaloTools["buffalo.auth_status"].handler(
  {},
);
assert(
  unauthenticatedStatus.localTools === "ready",
  "auth_status keeps local tools available without a token",
);
assert(
  unauthenticatedStatus.hostedTools === "needs-token",
  "auth_status asks for hosted auth without a token",
);
assert(
  unauthenticatedStatus.capabilityBoundary.currentState.includes(
    "owner-controlled",
  ),
  "auth_status states the account authority boundary",
);

const hostedProject = {
  ...draft.project,
  id: "project-1",
  builderId: "builder-1",
  createdAt: draft.project.createdAt.toISOString(),
  lastActiveAt: draft.project.lastActiveAt.toISOString(),
};
const hostedMcpProject = {
  ...hostedProject,
  id: "project-mcp",
  title: "buffalo-projects-mcp",
  description: "",
  githubRepoUrl: "https://github.com/rhinehart514/buffalo-projects-mcp",
  primarySkills: [],
};
const today = new Date().toISOString().slice(0, 10);
let savedWorkPayload: SmokePayload = {};
let vouchPayload: SmokePayload = {};
let ignoredKeysPayload: string[] = [];

async function readJsonBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) {
    return {};
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return isSmokePayload(parsed) ? parsed : {};
}

const hostedServer = createServer(async (request, response) => {
  response.setHeader("content-type", "application/json");

  if (request.headers.authorization !== "Bearer bp_smoke") {
    response.statusCode = 401;
    response.end(JSON.stringify({ error: "Unauthorized" }));
    return;
  }

  const url = new URL(request.url ?? "/", "http://127.0.0.1");

  if (url.pathname === "/api/builder/projects") {
    if (request.method === "POST") {
      response.statusCode = 201;
      response.end(JSON.stringify({ project: { id: "new-1", slug: "new-1" } }));
      return;
    }
    response.end(
      JSON.stringify({ projects: [hostedProject, hostedMcpProject] }),
    );
    return;
  }

  if (url.pathname === "/api/builder/projects/project-1") {
    response.end(JSON.stringify({ project: hostedProject }));
    return;
  }

  if (url.pathname === "/api/builder/work-entries") {
    if (request.method === "POST") {
      savedWorkPayload = await readJsonBody(request);
      response.statusCode = 201;
      response.end(
        JSON.stringify({
          handle: "smoke-builder",
          entry: {
            id: "work-1",
            projectId: savedWorkPayload["projectId"],
            source: savedWorkPayload["source"],
            title: savedWorkPayload["title"],
            annotation: savedWorkPayload["annotation"],
            visibility: savedWorkPayload["visibility"],
            dateKey: today,
            occurredAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
        }),
      );
      return;
    }

    const entries = [
      {
        id: "work-1",
        projectId: "project-1",
        source: "mcp",
        title: "Shipped MCP smoke path",
        visibility: "private",
        dateKey: today,
      },
      {
        id: "work-2",
        projectId: "project-1",
        source: "github_commit",
        title: "Wire velocity view",
        visibility: "public",
        dateKey: today,
      },
    ];
    const source = url.searchParams.get("source");
    response.end(
      JSON.stringify({
        entries: source
          ? entries.filter((entry) => entry.source === source)
          : entries,
        nextCursor: null,
      }),
    );
    return;
  }

  if (url.pathname === "/api/builder/me") {
    response.end(
      JSON.stringify({
        builder: {
          name: "Smoke Builder",
          handle: "smoke-builder",
          oneLiner: "Ships small tools weekly.",
        },
      }),
    );
    return;
  }

  if (
    url.pathname === "/api/builder/me/vouches" &&
    url.searchParams.get("view") === "count"
  ) {
    response.end(JSON.stringify({ count: 2 }));
    return;
  }

  if (url.pathname === "/api/builder/me/vouch-tokens") {
    vouchPayload = await readJsonBody(request);
    response.statusCode = 201;
    response.end(
      JSON.stringify({
        token: "vouch-smoke",
        url: "https://buffaloprojects.com/vouch/vouch-smoke",
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      }),
    );
    return;
  }

  if (url.pathname === "/api/builder/me/scan-ignore") {
    if (request.method === "PUT") {
      const body = await readJsonBody(request);
      ignoredKeysPayload = Array.isArray(body["keys"])
        ? body["keys"].filter((key): key is string => typeof key === "string")
        : [];
      response.end(JSON.stringify({ keys: ignoredKeysPayload }));
      return;
    }
    response.end(JSON.stringify({ keys: ignoredKeysPayload }));
    return;
  }

  response.statusCode = 404;
  response.end(JSON.stringify({ error: "Not found" }));
});
const hostedBaseUrl = await new Promise<string>((resolve) => {
  hostedServer.listen(0, "127.0.0.1", () => {
    const address = hostedServer.address();

    if (!isAddressInfo(address)) {
      throw new Error("Smoke server did not start.");
    }

    resolve(`http://127.0.0.1:${address.port}`);
  });
});
process.env["BUFFALO_BASE_URL"] = hostedBaseUrl;
process.env["BUFFALO_TOKEN"] = "bp_smoke";
const authenticatedStatus = await buffaloTools["buffalo.auth_status"].handler(
  {},
);
const listed = await buffaloTools["buffalo.list_projects"].handler({});
const fetched = await buffaloTools["buffalo.get_project"].handler({
  projectId: "project-1",
});
const added = await buffaloTools["buffalo.add_projects"].handler({
  projects: [{ title: "Lab Inventory", description: "A scanned project." }],
});
const savedWork = await buffaloTools["buffalo.log_work"].handler({
  projectId: "project-1",
  title: "Shipped MCP smoke path",
  note: "The agent captured a concrete work entry.",
  sourceUrl: "https://github.com/rhinehart514/buffalo-projects-mcp/pull/1",
  visibility: "private",
});
const listedWork = await buffaloTools["buffalo.list_work"].handler({
  projectId: "project-1",
  source: "mcp",
});
const velocity = await buffaloTools["buffalo.get_work_summary"].handler({
  projectId: "project-1",
  days: 7,
});
const vouch = await buffaloTools["buffalo.request_vouch"].handler({
  projectId: "project-1",
  note: "Please validate this work.",
  expiresInDays: 7,
});
const refresh = await buffaloTools["buffalo.refresh_projects"].handler({
  roots: [process.cwd()],
  maxCandidates: 10,
});
const ignored = await buffaloTools["buffalo.ignore_projects"].handler({
  keys: [inventory.candidates[0]!.sourceKey],
});
// Run a real client against the real server in-process and verify what an
// MCP Apps host (Claude/ChatGPT) would see: the tool advertises its ui://
// resource, the resource serves the self-contained HTML view, and the tool
// result carries both plain text (graceful degradation) and
// structuredContent (what the card renders).
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const appsServer = createBuffaloMcpServer();
const appsClient = new Client({ name: "smoke-client", version: "0.0.0" });
await Promise.all([
  appsServer.connect(serverTransport),
  appsClient.connect(clientTransport),
]);

const listedTools = await appsClient.listTools();
const velocityTool = listedTools.tools.find(
  (tool) => tool.name === "buffalo.get_work_summary",
);
assert(velocityTool, "buffalo.get_work_summary is listed");
// SAFETY: the MCP SDK exposes the tool input schema as a JSON-schema object.
const velocityInputProperties = (
  velocityTool.inputSchema as {
    properties?: Record<string, unknown>;
  }
).properties;
assert(
  !velocityInputProperties?.["baseUrl"] && !velocityInputProperties?.["token"],
  "hosted tool schemas do not expose credential or destination overrides",
);
// SAFETY: this tool's registration supplies the documented MCP Apps metadata shape.
const velocityToolUi = velocityTool._meta?.["ui"] as
  | { resourceUri?: string }
  | undefined;
assert(
  velocityToolUi?.resourceUri === profileCardResourceUri,
  "buffalo.get_work_summary declares its MCP App view via _meta.ui.resourceUri",
);
assert(
  velocityTool._meta?.["ui/resourceUri"] === profileCardResourceUri,
  "buffalo.get_work_summary keeps the legacy ui/resourceUri key for older hosts",
);

const listedResources = await appsClient.listResources();
const cardResource = listedResources.resources.find(
  (resource) => resource.uri === profileCardResourceUri,
);
assert(cardResource, "profile card ui:// resource is listed");
assert(
  cardResource.mimeType === "text/html;profile=mcp-app",
  "profile card resource uses the MCP Apps MIME type",
);

const readCard = await appsClient.readResource({
  uri: profileCardResourceUri,
});
const cardContent = readCard.contents[0];
assert(
  cardContent !== undefined &&
    cardContent.mimeType === "text/html;profile=mcp-app" &&
    "text" in cardContent &&
    cardContent.text.length > 0,
  "profile card resource read returns HTML text with the MCP Apps MIME type",
);
const cardHtml = cardContent.text;
assert(
  cardHtml.includes("Buffalo Projects") &&
    cardHtml.includes("heatmap") &&
    !/\bsrc=["']https?:/.test(cardHtml),
  "profile card HTML is self-contained Buffalo Projects markup",
);
// Parse the inline bundle the way a browser would. This catches whole-script
// corruption (e.g. `$&`-style substitution artifacts from templating) that
// string-presence checks sail past — a card that does not parse renders as a
// blank iframe in every host.
{
  const scriptMatch = cardHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert(scriptMatch?.[1], "profile card HTML contains its inline bundle");
  try {
    new Function(scriptMatch[1].replaceAll("<\\/script", "</script"));
  } catch (error) {
    assert(
      false,
      `profile card inline bundle is not parseable JavaScript: ${String(error)}`,
    );
  }
}

const appsVelocityResult = await appsClient.callTool({
  name: "buffalo.get_work_summary",
  arguments: { days: 7 },
});
// SAFETY: the real get_work_summary tool returns this documented structuredContent shape.
const appsVelocity = appsVelocityResult.structuredContent as {
  totalEntries?: number;
  byDay?: Record<string, number>;
  builder?: { handle?: string; profileUrl?: string; vouchCount?: number };
};
assert(
  Array.isArray(appsVelocityResult.content) &&
    appsVelocityResult.content.some((block) => block.type === "text"),
  "get_work_summary keeps plain text content for hosts without MCP Apps",
);
assert(
  appsVelocity?.totalEntries === 2,
  "get_work_summary structuredContent carries the velocity summary",
);
assert(
  (appsVelocity.byDay?.[today] ?? 0) === 2,
  "get_work_summary structuredContent carries real day counts for the heatmap",
);
assert(
  appsVelocity.builder?.handle === "smoke-builder" &&
    appsVelocity.builder?.profileUrl === `${hostedBaseUrl}/b/smoke-builder` &&
    appsVelocity.builder?.vouchCount === 2,
  "get_work_summary structuredContent carries builder identity and vouch count",
);
await appsClient.close();
await appsServer.close();
// Boot the real HTTP entrypoint, drive it with a real MCP client over
// Streamable-HTTP, and prove: (1) the server boots and accepts a live MCP
// session; (2) the /health probe answers; (3) auth is enforced per request —
// the builder token rides the Authorization header and is forwarded to the
// hosted API, so a hosted tool call routed through HTTP returns the same data
// as the in-process path. Point the HTTP server's hosted base URL at the smoke
// hosted server so the round-trip is verifiable without the network.
process.env["BUFFALO_BASE_URL"] = hostedBaseUrl;
delete process.env["BUFFALO_TOKEN"]; // force header-based per-request auth
const httpPort = 31947;
process.env["PORT"] = String(httpPort);
process.env["HOST"] = "127.0.0.1";
const bootedHttpServer = await runHttpServer();
const httpUrl = `http://127.0.0.1:${httpPort}`;

// Health probe answers without auth.
const healthResponse = await fetch(`${httpUrl}/health`);
// SAFETY: the local smoke server emits this fixed health response contract.
const health = (await healthResponse.json()) as {
  ok?: boolean;
  transport?: string;
};
assert(
  healthResponse.status === 200 &&
    health.ok === true &&
    health.transport === "streamable-http",
  "HTTP transport health check reports a live streamable-http server",
);

// Missing credentials are rejected before any MCP work.
const unauthInit = await fetch(`${httpUrl}/mcp`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "smoke", version: "0.0.0" },
    },
  }),
});
assert(
  unauthInit.status === 401,
  "HTTP transport rejects MCP requests without a builder token",
);

// A real MCP client connects over Streamable-HTTP with the builder token on the
// Authorization header, lists tools, and calls a hosted tool end to end.
const httpTransport = new StreamableHTTPClientTransport(
  new URL(`${httpUrl}/mcp`),
  {
    requestInit: {
      headers: { authorization: "Bearer bp_smoke" },
    },
  },
);
const httpClient = new Client({ name: "smoke-http-client", version: "0.0.0" });
await httpClient.connect(httpTransport);

const httpTools = await httpClient.listTools();
assert(
  httpTools.tools.some((tool) => tool.name === "buffalo.list_projects"),
  "HTTP transport advertises the hosted tools over a real session",
);

// The token from the Authorization header must reach the hosted API: this tool
// has no `token` argument, so it can only succeed if per-request auth flowed
// through the async request context to the hosted fetch.
const httpListProjects = await httpClient.callTool({
  name: "buffalo.list_projects",
  arguments: {},
});
const httpListText = Array.isArray(httpListProjects.content)
  ? httpListProjects.content
      .filter(
        (block): block is { type: "text"; text: string } =>
          block.type === "text",
      )
      .map((block) => block.text)
      .join("\n")
  : "";
assert(
  httpListText.includes("project(s) on your Buffalo page") ||
    httpListText.includes('"projects"'),
  "HTTP transport forwards the per-request builder token to the hosted API",
);

// auth_status over HTTP reports the token came from the HTTP session, not env.
const httpAuthStatus = await httpClient.callTool({
  name: "buffalo.auth_status",
  arguments: {},
});
const httpAuthText = Array.isArray(httpAuthStatus.content)
  ? httpAuthStatus.content
      .filter(
        (block): block is { type: "text"; text: string } =>
          block.type === "text",
      )
      .map((block) => block.text)
      .join("\n")
  : "";
assert(
  httpAuthText.includes('"tokenSource": "http-session"'),
  "HTTP transport auth_status attributes the token to the HTTP session",
);

await httpClient.close();
await new Promise<void>((resolve) => {
  bootedHttpServer.close(() => resolve());
});

hostedServer.close();

assert(listed.projects.length >= 1, "list_projects returned hosted projects");
assert(
  authenticatedStatus.hostedTools === "verified",
  "auth_status verifies hosted auth",
);
assert(
  fetched.project?.id === "project-1",
  "get_project returned hosted project",
);
assert(added.created.length === 1, "add_projects created a project");
assert(
  added.created[0]?.url.includes("/app/new-1"),
  "add_projects returned the workspace URL",
);
assert(
  savedWork.handle === "smoke-builder",
  "log_work returned builder handle",
);
assert(
  savedWork.url?.includes("/b/smoke-builder"),
  "log_work returned page URL",
);
assert(savedWorkPayload["source"] === "mcp", "log_work writes MCP source");
const savedOperationId = savedWorkPayload["operationId"];
assert(
  isString(savedOperationId) && savedOperationId.startsWith("mcp:"),
  "log_work sends stable operation id",
);
assert(
  savedWorkPayload["sourceUrl"] ===
    "https://github.com/rhinehart514/buffalo-projects-mcp/pull/1",
  "log_work sends sourceUrl",
);
assert(listedWork.count === 1, "list_work filters by source");
assert(
  velocity.totalEntries === 2,
  "get_work_summary counts recent work entries",
);
assert(
  velocity.bySource["github"] === 1,
  "get_work_summary buckets GitHub work",
);
assert(vouch.token === "vouch-smoke", "request_vouch returned token");
assert(
  vouchPayload["projectId"] === "project-1",
  "request_vouch sends project id",
);
assert(refresh.matches.length >= 1, "refresh_projects matched hosted project");
assert(
  ignored.keys.includes(inventory.candidates[0]!.sourceKey),
  "ignore_projects returned ignored key",
);
assert(
  readBuffaloResource("buffalo://schema/project"),
  "schema resource is readable",
);
assert(readBuffaloResource("buffalo://rubric"), "rubric resource is readable");
assert(
  readBuffaloResource("buffalo://templates/engineering"),
  "template resource is readable",
);
assert(
  Array.isArray(readBuffaloResource("buffalo://examples/engineering")),
  "examples resource is readable",
);
assert(
  buffaloPrompts["buffalo:intake"].includes("draft"),
  "intake prompt is registered",
);
assert(
  buffaloPrompts["buffalo:first-work-record"].includes("private"),
  "first work record prompt is registered",
);

console.log(
  JSON.stringify(
    {
      ok: true,
      tools: Object.keys(buffaloTools),
      prompts: Object.keys(buffaloPrompts),
      suggestions: suggestions.length,
      hostedProjects: listed.projects.length,
      hostedWorkEntries: listedWork.count,
      velocityEntries: velocity.totalEntries,
      resumeHighlights: resumeBrief.projectHighlights.length,
    },
    null,
    2,
  ),
);
