import {
  askRecordSchema,
  type AskCommand,
  mcpProjectBriefResponseSchema as projectBriefResponseSchema,
  mcpProjectModelResponseSchema as projectModelResponseSchema,
  mcpProjectFocusResponseSchema as projectFocusResponseSchema,
  mcpAgentTasksResponseSchema as agentTasksResponseSchema,
  mcpAgentTaskResponseSchema as agentTaskResponseSchema,
  mcpProjectConnectionsResponseSchema as projectConnectionsResponseSchema,
} from "@buffalo/schema";
import { createProjectRequest } from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { content, evidenceInput } from "./format.js";
import { retryProjectModelChange } from "@buffalo/project-client";
import { createScanIgnoreClient, httpTimeoutMs } from "@buffalo/project-client";
import { createHash, randomUUID } from "node:crypto";
import {
  draftProject,
  suggestEvidence,
  type DraftProjectInput,
} from "@buffalo/core/projects";
import { hostedRequestError } from "@buffalo/project-client";
import { scanCodebase } from "@buffalo/scanner";
import { appendMilestoneMarkdown, localDateString } from "@buffalo/projectmd";
import { z } from "zod";

import {
  authStatus,
  hostedFetch,
  hostedProjectRepository,
  hostedReadConfig,
} from "./hosted.js";
import { realScanRoot, redactedRootLabel } from "./security.js";
import {
  addProjectsInputSchema,
  agentTaskDecideInputSchema,
  agentTaskListInputSchema,
  listAsksInputSchema,
  resolveAskInputSchema,
  saveAskInputSchema,
  withdrawAskInputSchema,
  agentTaskRequestInputSchema,
  authStatusInputSchema,
  buildEvidenceGraphInputSchema,
  buildResumeBriefInputSchema,
  findProjectsInputSchema,
  draftProjectInputSchema,
  suggestEvidenceInputSchema,
  getProjectInputSchema,
  hostedReadInputSchema,
  ignoreProjectsInputSchema,
  listWorkInputSchema,
  previewProjectWritesInputSchema,
  previewWorkEntryInputSchema,
  projectBriefInputSchema,
  projectFocusInputSchema,
  projectModelChangeInputSchema,
  projectModelReadInputSchema,
  refreshProjectsInputSchema,
  requestVouchInputSchema,
  saveWorkInputSchema,
  scanRepoInputSchema,
  updateProjectInputSchema,
  workSummaryInputSchema,
} from "./schemas.js";
import {
  existingProjectSignals,
  findMachineProjects,
  projectWritePreview,
  readRemoteIgnoreKeys,
} from "./discovery.js";
import { buildResumeBrief } from "./discoveryBrief.js";
import { buildEvidenceGraph } from "./discoveryEvidence.js";
import { refreshProjectSuggestions } from "./discoveryRefresh.js";
import {
  fetchVelocityBuilder,
  stableWorkOperationId,
  summarizeVelocity,
  type VelocityWorkEntry,
} from "./work.js";

interface LogWorkResponse {
  entry: unknown;
  handle?: string | null;
}

interface WorkEntriesResponse {
  entries: VelocityWorkEntry[];
  nextCursor?: string | null;
}

const workEntriesResponseSchema = z.object({
  entries: z.array(z.record(z.string(), z.unknown())),
  nextCursor: z.string().nullable().optional(),
});

async function readWorkPage(input: {
  limit: number;
  projectId?: string;
  source?: string;
  cursor?: string;
}): Promise<WorkEntriesResponse> {
  const params = new URLSearchParams({ own: "1", limit: String(input.limit) });
  if (input.projectId) params.set("projectId", input.projectId);
  if (input.source) params.set("source", input.source);
  if (input.cursor) params.set("cursor", input.cursor);
  const response = await hostedFetch(
    `/api/builder/work-entries?${params.toString()}`,
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(
      response,
      "read your work entries",
      detail || undefined,
    );
  }
  return workEntriesResponseSchema.parse(await response.json());
}

interface VouchTokenResponse {
  token: string;
  url: string;
  expiresAt: string;
}

interface IgnoreKeysResponse {
  keys: string[];
}

interface CreatedProjectResponse {
  project: { id: string };
}

interface ProjectUpdateBody {
  description?: string;
  primarySkills?: string[];
  proofStatements?: string[];
  githubRepoUrl?: string;
  evidenceBindings?: { customUrls: string[] };
}

interface UpdatedProjectResponse {
  project: unknown;
}

/**
 * One hosted JSON call. Bodies go through JSON.stringify, which drops
 * undefined fields, so optional inputs are omitted rather than sent as null.
 * Errors carry the server's detail so the agent can say
 * exactly why a write was refused (wrong revision, read-only access, rule).
 */
async function hostedJson<Result extends z.ZodType>(
  path: string,
  action: string,
  schema: Result,
  postBody?: string,
): Promise<z.output<Result>> {
  const response = await hostedFetch(
    path,
    postBody === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: postBody,
        },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return schema.parse(await response.json());
}

function projectQuery(projectId: string, sessionId?: string) {
  const params = new URLSearchParams({ projectId });
  if (sessionId) params.set("sessionId", sessionId);
  return params.toString();
}

function readProjectModel(projectId: string) {
  return hostedJson(
    `/api/project-model?${projectQuery(projectId)}`,
    "read the Project model",
    projectModelResponseSchema,
  );
}

const asksResponseSchema = z.object({ asks: z.array(askRecordSchema) });
const askResponseSchema = z.object({ ask: askRecordSchema });

/** What came in on one of the builder's Projects: responses to its asks, and pending invites. */
const incomingResponseSchema = z.object({
  responses: z.array(
    z.object({
      id: z.string(),
      askId: z.string(),
      subject: z.string(),
      senderName: z.string(),
      message: z.string(),
      reply: z.string().nullable(),
      status: z.enum(["sent", "replied", "closed", "withdrawn"]),
      createdAt: z.string(),
    }),
  ),
  invites: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["collaborator", "co_owner"]),
      inviteeEmail: z.string().nullable(),
      expiresAt: z.string(),
    }),
  ),
});

/** One of the builder's own asks, by id: its revision is what a change is checked against. */
async function ownAsk(askId: string) {
  const { asks } = await hostedJson(
    "/api/building/asks",
    "read your asks",
    asksResponseSchema,
  );
  const ask = asks.find((candidate) => candidate.id === askId);
  if (!ask) {
    throw new Error("No ask of yours has that id.");
  }
  return ask;
}

function changeAsk(command: AskCommand, action: string) {
  return hostedJson(
    "/api/building/asks",
    action,
    askResponseSchema,
    JSON.stringify(command),
  );
}

const OWNER_RULE =
  "Sending, publishing, and money actions require the Project owner: this tool never sends messages, publishes, or spends on the owner's behalf.";

function defineTool<
  Schema extends z.ZodObject<z.ZodRawShape>,
  Result,
>(definition: {
  name: string;
  title: string;
  schema: Schema;
  description: string;
  handler: (input: z.output<Schema>) => Result;
  readOnly?: boolean;
  destructive?: boolean;
  localOnly?: boolean;
  summary?: (result: Awaited<Result>, input: z.output<Schema>) => string;
}) {
  return {
    ...definition,
    localOnly: definition.localOnly ?? false,
    register(server: McpServer) {
      server.registerTool(
        definition.name,
        {
          title: definition.title,
          description: definition.description,
          inputSchema: definition.schema.shape,
          annotations:
            definition.readOnly === undefined
              ? undefined
              : definition.destructive === undefined
                ? { readOnlyHint: definition.readOnly }
                : {
                    readOnlyHint: definition.readOnly,
                    destructiveHint: definition.destructive,
                  },
        },
        async (rawInput) => {
          const input = definition.schema.parse(rawInput);
          const result = await definition.handler(input);
          return content(result, definition.summary?.(result, input));
        },
      );
    },
  };
}

export const buffaloTools = {
  "buffalo.auth_status": defineTool({
    name: "buffalo.auth_status",
    title: "Check Buffalo account connection",
    schema: authStatusInputSchema,
    readOnly: true,
    summary: (result) =>
      result.authenticated
        ? "✓ Buffalo account connection is ready for hosted tools."
        : "Buffalo local tools are ready; hosted tools need BUFFALO_TOKEN.",
    description:
      "Check whether Buffalo MCP has a connected Builder account for owner-authorized Project and WorkEntry reads and writes, and return setup instructions without exposing credentials to model input.",
    handler: (input: z.infer<typeof authStatusInputSchema>) =>
      authStatus(input),
  }),
  "buffalo.draft_project": defineTool({
    name: "buffalo.draft_project",
    title: "Draft Buffalo Project",
    schema: draftProjectInputSchema,
    summary: (result) =>
      `✓ drafted "${result.project?.title ?? "your project"}" (${result.project?.templateType ?? "generic"} template). Show it to the Builder. This is not a WorkEntry; preview the exact Project fields and create it only after explicit approval.`,
    description:
      "Create a structured Buffalo Project draft from a conversational description and optional context. The draft is not a persisted Project or WorkEntry.",
    handler: (input: DraftProjectInput) => draftProject(input),
  }),
  "buffalo.suggest_evidence": defineTool({
    name: "buffalo.suggest_evidence",
    title: "Suggest Buffalo evidence",
    schema: suggestEvidenceInputSchema,
    readOnly: true,
    description:
      "Suggest inspectable evidence from agent context without attaching or publishing anything.",
    handler: (input: z.infer<typeof suggestEvidenceInputSchema>) =>
      suggestEvidence(evidenceInput(input)),
  }),
  "buffalo.preview_work_entry": defineTool({
    name: "buffalo.preview_work_entry",
    title: "Preview Buffalo milestone",
    schema: previewWorkEntryInputSchema,
    readOnly: true,
    summary: (_, input) =>
      `✓ milestone "${input.title}" previewed — appended to the project.md draft. Nothing saved yet; persist a real work unit with buffalo.log_work.`,
    description:
      "Preview only — returns project.md with a dated work entry appended so the builder can review the edit. Nothing is saved. To persist a real shipped unit of work to the record, use buffalo.log_work.",
    handler: (input: z.infer<typeof previewWorkEntryInputSchema>) => ({
      markdown: appendMilestoneMarkdown(input.markdown, {
        title: input.title,
        note: input.note,
        date: input.date ?? localDateString(),
      }),
    }),
  }),
  "buffalo.log_work": defineTool({
    name: "buffalo.log_work",
    title: "Log Buffalo work entry",
    schema: saveWorkInputSchema,
    readOnly: false,
    summary: (result) =>
      result.url
        ? `✓ logged to your work log — live at ${result.url}`
        : "✓ logged to your work log. Your page is updated.",
    description:
      "Log a real shipped unit of work as a WorkEntry in the Builder's Buffalo record — a feature merged, bug fixed, release cut, document, or decision. Pass a one-line summary of what the Builder accomplished (their contribution, not raw diffs). WorkEntries are private by default and may be attached to one authorized Project. Idempotent (safe to retry). Do not log trivial or in-progress steps. Requires a server-configured Buffalo account connection.",
    handler: async (input: z.infer<typeof saveWorkInputSchema>) => {
      const { baseUrl } = hostedReadConfig();
      const response = await hostedFetch("/api/builder/work-entries", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          title: input.title,
          annotation: input.note,
          projectId: input.projectId,
          source: "mcp",
          operationId: stableWorkOperationId(input),
          sourceUrl: input.sourceUrl,
          visibility: input.visibility,
        }),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw hostedRequestError(
          response,
          "save your work entry",
          detail || undefined,
        );
      }
      const data: LogWorkResponse = await response.json();
      const host = baseUrl.replace(/\/+$/g, "");
      return {
        entry: data.entry,
        handle: data.handle ?? null,
        url: data.handle ? `${host}/b/${data.handle}` : null,
      };
    },
  }),
  "buffalo.list_work": defineTool({
    name: "buffalo.list_work",
    title: "List Buffalo work entries",
    schema: listWorkInputSchema,
    readOnly: true,
    summary: (result) => `${result.count} work entries found.`,
    description:
      "Read the Builder's recent private WorkEntries. Call this at the start of a session to build on their reported history instead of starting cold. A WorkEntry records activity; it does not prove an external Result.",
    handler: async (input: z.infer<typeof listWorkInputSchema>) => {
      const page = await readWorkPage({ ...input, limit: input.limit ?? 50 });
      return {
        entries: page.entries,
        count: page.entries.length,
        nextCursor: page.nextCursor ?? null,
      };
    },
  }),
  "buffalo.get_work_summary": {
    description:
      "Summarize recent work by source, active day, and latest entries from the authenticated builder's work log. In hosts that support MCP Apps, the result also renders as an inline Buffalo Projects profile card.",
    handler: async (input: z.infer<typeof workSummaryInputSchema>) => {
      const [entries, builder] = await Promise.all([
        (async () => {
          const entries: VelocityWorkEntry[] = [];
          let cursor: string | null | undefined;
          while (cursor !== null) {
            const page = await readWorkPage({
              projectId: input.projectId,
              limit: 100,
              cursor: cursor ?? undefined,
            });
            entries.push(...page.entries);
            cursor =
              page.nextCursor && page.nextCursor !== cursor
                ? page.nextCursor
                : null;
          }
          return entries;
        })(),
        fetchVelocityBuilder(),
      ]);
      const summary = summarizeVelocity(entries, input.days ?? 30);
      return builder ? { ...summary, builder } : summary;
    },
  },
  "buffalo.request_vouch": defineTool({
    name: "buffalo.request_vouch",
    title: "Request Buffalo vouch",
    schema: requestVouchInputSchema,
    readOnly: false,
    summary: (result) => `✓ vouch link created — ${result.url}`,
    description:
      "Create a vouch request link for the authenticated builder or a specific project. Use after meaningful work is logged and the builder wants someone who saw it to say so. Vouches show as not confirmed.",
    handler: async (input: z.infer<typeof requestVouchInputSchema>) => {
      const response = await hostedFetch("/api/builder/me/vouch-tokens", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          projectId: input.projectId,
          note: input.note,
          expiresInDays: input.expiresInDays,
        }),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw hostedRequestError(
          response,
          "create the vouch link",
          detail || undefined,
        );
      }
      const result: VouchTokenResponse = await response.json();
      return result;
    },
  }),
  "buffalo.list_projects": defineTool({
    name: "buffalo.list_projects",
    title: "List Buffalo Projects",
    schema: hostedReadInputSchema,
    readOnly: true,
    summary: (result) =>
      `${result.projects.length} project(s) on your Buffalo page.`,
    description:
      "Read the connected Builder's authorized Projects from the hosted API. Requires a server-configured Buffalo account connection.",
    handler: async (_input: z.infer<typeof hostedReadInputSchema>) => ({
      projects: await hostedProjectRepository().list(),
    }),
  }),
  "buffalo.get_project": defineTool({
    name: "buffalo.get_project",
    title: "Get Buffalo Project",
    schema: getProjectInputSchema,
    readOnly: true,
    description:
      "Read one Project by ID through the connected Builder's existing authority. Requires a server-configured Buffalo account connection.",
    handler: async (input: z.infer<typeof getProjectInputSchema>) => ({
      project: await hostedProjectRepository().get(input.projectId),
    }),
  }),
  "buffalo.scan_repo": defineTool({
    name: "buffalo.scan_repo",
    title: "Scan codebase for Projects",
    schema: scanRepoInputSchema,
    readOnly: true,
    localOnly: true,
    summary: (result) => {
      const workspaces = result.candidates.filter(
        (candidate) => candidate.groupingKind === "workspace-package",
      ).length;
      return `✓ found ${result.candidates.length} candidate Project(s)${workspaces ? ` (${workspaces} workspace packages)` : ""}. Review with the builder, then add the chosen ones with buffalo.add_projects.`;
    },
    description:
      "Scan one explicitly approved local codebase and propose the distinct projects worth adding to the builder's Buffalo page. Read-only. Detects coherent efforts; does NOT judge quality. Provide cwd or configure BUFFALO_SCAN_CWD; the server working directory is never used implicitly. Sensitive or filesystem-root paths are rejected.",
    handler: async (input: z.infer<typeof scanRepoInputSchema>) => {
      const requestedCwd = input.cwd ?? process.env["BUFFALO_SCAN_CWD"];
      if (!requestedCwd) {
        throw new Error(
          "buffalo.scan_repo requires an explicit cwd or BUFFALO_SCAN_CWD approved root; it will not scan the MCP server working directory implicitly.",
        );
      }
      const scanRoot = realScanRoot(requestedCwd);
      if (scanRoot.error) {
        throw new Error(
          `Cannot scan ${redactedRootLabel(scanRoot.path)}: ${scanRoot.error}`,
        );
      }
      const cwd = scanRoot.path;
      const remoteIgnoreKeys = await readRemoteIgnoreKeys();
      const { existingRepoUrls, existingTitles } =
        await existingProjectSignals();
      return scanCodebase({
        cwd,
        sinceDays: input.sinceDays,
        maxCandidates: input.maxCandidates,
        existingRepoUrls,
        existingTitles,
        ignoreKeys: [
          ...new Set([...(input.ignoreKeys ?? []), ...remoteIgnoreKeys]),
        ],
      });
    },
  }),
  "buffalo.find_projects": defineTool({
    name: "buffalo.find_projects",
    title: "Find Buffalo Projects on machine",
    schema: findProjectsInputSchema,
    readOnly: true,
    localOnly: true,
    summary: (result) =>
      `✓ found ${result.candidates.length} candidate Project(s) across ${result.approval.scannedRoots.length} approved root(s). Show the preview before adding anything.`,
    description:
      "Scan approved local roots for project-like repos/folders, dedupe against the builder's Buffalo account, apply the remote never-list, and return a redacted preview. Read-only; do not call buffalo.add_projects until the builder approves specific candidates.",
    handler: (input: z.infer<typeof findProjectsInputSchema>) =>
      findMachineProjects(input),
  }),
  "buffalo.preview_project_writes": defineTool({
    name: "buffalo.preview_project_writes",
    title: "Preview Buffalo Project writes",
    schema: previewProjectWritesInputSchema,
    readOnly: true,
    summary: (result) =>
      `Preview ready: ${result.count} link-only Project(s), no local paths or file contents included.`,
    description:
      "Show exactly what project fields would be sent to Buffalo before calling buffalo.add_projects. Redacts local filesystem paths and confirms file contents/secrets are not sent.",
    handler: (input: z.infer<typeof previewProjectWritesInputSchema>) =>
      projectWritePreview(input.projects),
  }),
  "buffalo.refresh_projects": defineTool({
    name: "buffalo.refresh_projects",
    title: "Refresh Buffalo Projects",
    schema: refreshProjectsInputSchema,
    readOnly: true,
    localOnly: true,
    summary: (result) =>
      `✓ matched ${result.matches.length} existing Project(s); review suggestions before saving.`,
    description:
      "Read hosted projects, rescan approved local roots, and propose project updates or private work entries. Read-only; review with the builder before saving updates.",
    handler: (input: z.infer<typeof refreshProjectsInputSchema>) =>
      refreshProjectSuggestions(input),
  }),
  "buffalo.build_resume_brief": defineTool({
    name: "buffalo.build_resume_brief",
    title: "Build Buffalo resume brief",
    schema: buildResumeBriefInputSchema,
    readOnly: true,
    localOnly: true,
    summary: (result) =>
      `Resume brief ready: ${result.projectHighlights.length} Project highlight(s), ${result.coreSkills.length} core skill(s), no raw file contents.`,
    description:
      "Build a resume-quality builder brief from approved local project metadata and git/package signals. Read-only. Returns synthesized summaries and bullets, not raw source file contents.",
    handler: (input: z.infer<typeof buildResumeBriefInputSchema>) =>
      buildResumeBrief(input),
  }),
  "buffalo.build_evidence_graph": defineTool({
    name: "buffalo.build_evidence_graph",
    title: "Build Buffalo evidence graph",
    schema: buildEvidenceGraphInputSchema,
    readOnly: true,
    localOnly: true,
    summary: (result) =>
      `Evidence graph ready: ${result.summary.projectCount} Project(s), ${result.summary.skillCount} skill(s), ${result.summary.proofGapCount} proof gap(s).`,
    description:
      "Build the Builder-side evidence graph from approved local metadata: Projects, skills, claims, evidence, confidence, and proof gaps. Read-only; it does not infer access to Jobs, Events, funding, or other source-owned paths.",
    handler: (input: z.infer<typeof buildEvidenceGraphInputSchema>) =>
      buildEvidenceGraph(input),
  }),
  "buffalo.ignore_projects": defineTool({
    name: "buffalo.ignore_projects",
    title: "Ignore Buffalo Project candidates",
    schema: ignoreProjectsInputSchema,
    readOnly: false,
    summary: (_, input) =>
      `✓ ignored ${input.keys.length} candidate key(s) for future scans.`,
    description:
      "Add candidate source keys to the builder's remote never-list so they do not reappear in future MCP or CLI scans. Requires a server-configured Buffalo account connection.",
    handler: async (input: z.infer<typeof ignoreProjectsInputSchema>) => {
      const response = await createScanIgnoreClient({
        ...hostedReadConfig(),
        timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
      }).write(input.keys);
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw hostedRequestError(
          response,
          "update your ignored project keys",
          detail || undefined,
        );
      }
      const result: IgnoreKeysResponse = await response.json();
      return result;
    },
  }),
  "buffalo.add_projects": defineTool({
    name: "buffalo.add_projects",
    title: "Add Buffalo Projects",
    schema: addProjectsInputSchema,
    readOnly: false,
    summary: (result) => {
      const lines = result.created
        .map((created) => `  • ${created.title} → ${created.url}`)
        .join("\n");
      return `Added ${result.created.length} Project(s); ${result.failed.length} failed. Created Projects are link-only — finish and publish in your workspace.\n${lines}`;
    },
    description:
      "Persist chosen scan candidates as link-only Buffalo projects (publishing stays explicit). Accepts free-form title/description so the co-pilot can refine the scan output. Returns new project IDs and the workspace URL to finish + publish each. Requires a server-configured Buffalo account connection.",
    handler: async (input: z.infer<typeof addProjectsInputSchema>) => {
      const { baseUrl } = hostedReadConfig();
      const host = baseUrl.replace(/\/+$/g, "");
      const created: { title: string; projectId: string; url: string }[] = [];
      const failed: { title: string; error: string }[] = [];
      for (const [index, project] of input.projects.entries()) {
        const operationId = `mcp:${createHash("sha256")
          .update(JSON.stringify([index, project]))
          .digest("hex")}`;
        try {
          const response = await createProjectRequest(
            {
              ...hostedReadConfig(),
              timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
            },
            JSON.stringify({
              title: project.title,
              description: project.description,
              privacy: "link",
              primarySkills: project.primarySkills,
              githubRepoUrl: project.githubRepoUrl,
              evidenceBindings: project.evidenceUrls
                ? { customUrls: project.evidenceUrls }
                : undefined,
            }),
            operationId,
          );
          if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw hostedRequestError(
              response,
              `create "${project.title}"`,
              detail || undefined,
            );
          }
          const data: CreatedProjectResponse = await response.json();
          created.push({
            title: project.title,
            projectId: data.project.id,
            url: `${host}/app/${data.project.id}`,
          });
        } catch (error) {
          failed.push({
            title: project.title,
            error:
              error instanceof Error
                ? error.message
                : "Could not create project.",
          });
        }
      }
      return { created, failed };
    },
  }),
  "buffalo.update_project": defineTool({
    name: "buffalo.update_project",
    title: "Add detail to a Buffalo Project",
    schema: updateProjectInputSchema,
    readOnly: false,
    summary: (_, input) => `✓ updated Project ${input.projectId}.`,
    description:
      "Add builder-provided detail to an existing Buffalo project — description, skills, proof statements, evidence links, repo URL. Asks are their own records: use buffalo.save_ask. Nothing is scored or gated. Requires a server-configured Buffalo account connection.",
    handler: async (input: z.infer<typeof updateProjectInputSchema>) => {
      const body: ProjectUpdateBody = {};
      if (input.description !== undefined) {
        body["description"] = input.description;
      }
      if (input.primarySkills) {
        body["primarySkills"] = input.primarySkills;
      }
      if (input.proofStatements) {
        body["proofStatements"] = input.proofStatements;
      }
      if (input.githubRepoUrl) {
        body["githubRepoUrl"] = input.githubRepoUrl;
      }
      if (input.evidenceUrls) {
        body["evidenceBindings"] = { customUrls: input.evidenceUrls };
      }
      const response = await hostedFetch(
        `/api/builder/projects/${encodeURIComponent(input.projectId)}`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw hostedRequestError(
          response,
          "update the project",
          detail || undefined,
        );
      }
      const result: UpdatedProjectResponse = await response.json();
      return result;
    },
  }),
  "buffalo.list_asks": defineTool({
    name: "buffalo.list_asks",
    title: "List a Buffalo Project's asks",
    schema: listAsksInputSchema,
    readOnly: true,
    summary: (result) => `${result.asks.length} ask(s) on this Project.`,
    description:
      "Read every ask on one of the Builder's own Projects, with its state: draft, published, resolved, withdrawn, and its day. An ask is the owner's own words about what the Project needs or offers; a Project can have three open at once. Read-only.",
    handler: (input: z.infer<typeof listAsksInputSchema>) =>
      hostedJson(
        `/api/building/asks?${new URLSearchParams({ projectId: input.projectId })}`,
        "read the Project's asks",
        asksResponseSchema,
      ),
  }),
  "buffalo.list_project_responses": defineTool({
    name: "buffalo.list_project_responses",
    title: "List what came in on a Buffalo Project",
    schema: listAsksInputSchema,
    readOnly: true,
    summary: (result) =>
      `${result.responses.length} response(s) and ${result.invites.length} pending invite(s).`,
    description:
      "Read what people sent in answer to one of the Builder's own Projects' asks, with each reply, and the invites still waiting, for a Project the Builder owns or co-owns. Read-only: responding and replying are people's own acts, never an agent's.",
    handler: (input: z.infer<typeof listAsksInputSchema>) =>
      hostedJson(
        `/api/building/responses?${new URLSearchParams({ projectId: input.projectId })}`,
        "read what came in on the Project",
        incomingResponseSchema,
      ),
  }),
  "buffalo.save_ask": defineTool({
    name: "buffalo.save_ask",
    title: "Save a draft ask on a Buffalo Project",
    schema: saveAskInputSchema,
    readOnly: false,
    destructive: false,
    summary: (result) =>
      `✓ saved a draft ask. Only its owner can see it; they publish it on the Project page.`,
    description: `Save the owner's own words as a private draft ask on one of their Projects: what it needs or offers, who it hopes to reach, and the day it stops (within 90 days). Pass askId to change an ask already saved; a changed ask goes back to a draft. Use only words the Builder gave you. A draft shows to no one: the owner reads it on their Project page and publishes it there, approving its exact words. ${OWNER_RULE}`,
    handler: async (input: z.infer<typeof saveAskInputSchema>) => {
      const known = input.askId ? await ownAsk(input.askId) : null;
      return changeAsk(
        {
          action: "save",
          id: input.askId ?? randomUUID(),
          expectedRevision: known?.revision ?? 0,
          projectId: input.projectId,
          kind: input.kind,
          title: input.title,
          text: input.text,
          reach: input.reach ?? null,
          expiresOn: input.expiresOn,
        },
        "save the ask",
      );
    },
  }),
  "buffalo.resolve_ask": defineTool({
    name: "buffalo.resolve_ask",
    title: "Mark a Buffalo ask resolved",
    schema: resolveAskInputSchema,
    readOnly: false,
    destructive: false,
    summary: () => "✓ marked the ask resolved.",
    description:
      "Mark one of the Builder's own asks resolved, with how it ended in their words. A published ask stays on the Project page as resolved. Say it only when the Builder has said so.",
    handler: async (input: z.infer<typeof resolveAskInputSchema>) => {
      const known = await ownAsk(input.askId);
      return changeAsk(
        {
          action: "resolve",
          id: input.askId,
          expectedRevision: known.revision,
          resolution: input.resolution ?? "",
        },
        "resolve the ask",
      );
    },
  }),
  "buffalo.withdraw_ask": defineTool({
    name: "buffalo.withdraw_ask",
    title: "Withdraw a Buffalo ask",
    schema: withdrawAskInputSchema,
    readOnly: false,
    destructive: true,
    summary: () => "✓ withdrew the ask. It is off the Project page.",
    description:
      "Take one of the Builder's own asks off the Project page, or discard a draft. Say it only when the Builder has asked you to.",
    handler: async (input: z.infer<typeof withdrawAskInputSchema>) => {
      const known = await ownAsk(input.askId);
      return changeAsk(
        { action: "withdraw", id: input.askId, expectedRevision: known.revision },
        "withdraw the ask",
      );
    },
  }),
  "buffalo.project_brief": defineTool({
    name: "buffalo.project_brief",
    title: "Read Buffalo Project brief",
    schema: projectBriefInputSchema,
    readOnly: true,
    summary: (result) => result.text,
    description: `Read the start-of-session brief for one Project by projectId: the owners' ambition, goals with current vs target numbers, parts and their gaps, open next moves, who else is working on it right now, and open agent tasks. Returns the rendered text plus the structured model. Read-only. Call this before working on a Project. ${OWNER_RULE}`,
    handler: (input: z.infer<typeof projectBriefInputSchema>) =>
      hostedJson(
        `/api/project-model/brief?${projectQuery(input.projectId, input.sessionId)}`,
        "read the Project brief",
        projectBriefResponseSchema,
      ),
  }),
  "buffalo.project_model_read": defineTool({
    name: "buffalo.project_model_read",
    title: "Read Buffalo Project model",
    schema: projectModelReadInputSchema,
    readOnly: true,
    description: `Read one Project's model by projectId: ambition, goals, parts, next moves, its revision number, and whether you have edit or read access. Read-only. ${OWNER_RULE}`,
    handler: (input: z.infer<typeof projectModelReadInputSchema>) =>
      readProjectModel(input.projectId),
  }),
  "buffalo.project_model_change": defineTool({
    name: "buffalo.project_model_change",
    title: "Change Buffalo Project model",
    schema: projectModelChangeInputSchema,
    readOnly: false,
    destructive: false,
    summary: (result, input) =>
      `✓ applied ${input.changes.length} change(s); Project model is now at revision ${result.model.revision}.`,
    description: `Change one Project's model by projectId with a list of changes: setGoal, observeGoal, removeGoal, setPart, removePart, proposeMove, closeMove, setAmbition. Reads the current revision itself and retries once if someone else changed the model first. Owners can make any change; a collaborator with read access can only proposeMove. Changes the shared model the owners see, so make changes the Builder asked for or agreed to. ${OWNER_RULE}`,
    handler: async (input: z.infer<typeof projectModelChangeInputSchema>) => {
      const { result: response, attempts } = await retryProjectModelChange(
        () => readProjectModel(input.projectId),
        (current) =>
          hostedFetch("/api/project-model", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              project: current.context.reference,
              expectedRevision: current.model.revision,
              changes: input.changes,
            }),
          }),
        (result) => result.status === 409,
      );
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw hostedRequestError(
          response,
          "change the Project model",
          detail || undefined,
        );
      }
      return {
        ...projectModelResponseSchema.parse(await response.json()),
        attempts,
      };
    },
  }),
  "buffalo.project_focus": defineTool({
    name: "buffalo.project_focus",
    title: "Report Buffalo Project focus",
    schema: projectFocusInputSchema,
    readOnly: false,
    destructive: false,
    summary: (result) =>
      `${result.sessions.length} active session(s) on this Project; ${result.overlaps.length} overlapping path(s).`,
    description: `Report what this agent session is working on in one Project (summary, file paths, part, goals) so the owners and other agents can see it. Returns every active session on the Project and any file paths two sessions are both touching. Call at session start and when focus changes. ${OWNER_RULE}`,
    handler: async (input: z.infer<typeof projectFocusInputSchema>) => {
      const { context } = await readProjectModel(input.projectId);
      return hostedJson(
        "/api/project-model/focus",
        "report this session's focus",
        projectFocusResponseSchema,
        JSON.stringify({
          project: context.reference,
          focus: {
            sessionId: input.sessionId,
            agent: input.agent,
            summary: input.summary,
            paths: input.paths ?? [],
            partId: input.partId,
            goalIds: input.goalIds ?? [],
          },
        }),
      );
    },
  }),
  "buffalo.agent_task_list": defineTool({
    name: "buffalo.agent_task_list",
    title: "List Buffalo agent tasks",
    schema: agentTaskListInputSchema,
    readOnly: true,
    summary: (result) =>
      `${result.tasks.length} agent task(s) on this Project.`,
    description: `List the agent tasks on one Project by projectId, with each task's status (proposed, started, returned, accepted, rejected, failed, cancelled) and revision. Read-only. ${OWNER_RULE}`,
    handler: (input: z.infer<typeof agentTaskListInputSchema>) =>
      hostedJson(
        `/api/agent-tasks?${projectQuery(input.projectId)}`,
        "list the Project's agent tasks",
        agentTasksResponseSchema,
      ),
  }),
  "buffalo.agent_task_request": defineTool({
    name: "buffalo.agent_task_request",
    title: "Propose Buffalo agent task",
    schema: agentTaskRequestInputSchema,
    readOnly: false,
    destructive: false,
    summary: (result) =>
      `✓ proposed agent task ${result.task.id} (${result.task.status}). Nothing runs until the connecting owner starts it.`,
    description: `Propose sending one open next move on a Project to an owner's connected cloud agent (by connectionId and owner/name repo). This only creates a proposed task: nothing runs until the owner who connected that agent starts it. ${OWNER_RULE}`,
    handler: async (input: z.infer<typeof agentTaskRequestInputSchema>) => {
      const { context } = await readProjectModel(input.projectId);
      const { connections } = await hostedJson(
        `/api/agent-connections/project?${projectQuery(input.projectId)}`,
        "list the Project's agent connections",
        projectConnectionsResponseSchema,
      );
      const connection = connections.find(
        (candidate) => candidate.id === input.connectionId,
      );
      if (!connection) {
        throw new Error(
          `No agent connection ${input.connectionId} on this Project. Available: ${
            connections
              .map((candidate) => `${candidate.id} (${candidate.label})`)
              .join(", ") || "none — an owner connects one in Buffalo settings"
          }.`,
        );
      }
      return hostedJson(
        "/api/agent-tasks",
        "request the agent task",
        agentTaskResponseSchema,
        JSON.stringify({
          project: context.reference,
          moveId: input.moveId,
          connectionOwnerId: connection.builderId,
          connectionId: connection.id,
          repo: input.repo,
          note: input.note,
        }),
      );
    },
  }),
  "buffalo.agent_task_decide": defineTool({
    name: "buffalo.agent_task_decide",
    title: "Decide Buffalo agent task",
    schema: agentTaskDecideInputSchema,
    readOnly: false,
    destructive: true,
    summary: (result) =>
      `✓ agent task ${result.task.id} is now ${result.task.status}.`,
    description: `Move one agent task on a Project forward: start, cancel, accept, reject, or returned (with the artifactUrl of the agent's result, such as a pull request). Starting runs a cloud agent on the connecting owner's account, and accepting marks the result as taken, so only do either when that owner asked for it. Reads the task's revision itself when expectedRevision is omitted. ${OWNER_RULE}`,
    handler: async (input: z.infer<typeof agentTaskDecideInputSchema>) => {
      const { context } = await readProjectModel(input.projectId);
      let expectedRevision = input.expectedRevision;
      if (expectedRevision === undefined) {
        const { tasks } = await hostedJson(
          `/api/agent-tasks?${projectQuery(input.projectId)}`,
          "read the agent task",
          agentTasksResponseSchema,
        );
        const task = tasks.find((candidate) => candidate.id === input.taskId);
        if (!task) {
          throw new Error(`No agent task ${input.taskId} on this Project.`);
        }
        expectedRevision = task.revision;
      }
      const base = {
        project: context.reference,
        taskId: input.taskId,
        expectedRevision,
      };
      let body: string;
      if (input.decision === "returned") {
        if (!input.artifactUrl) {
          throw new Error(
            "A returned decision needs artifactUrl: the public link to the agent's result.",
          );
        }
        body = JSON.stringify({
          ...base,
          decision: "returned",
          artifactUrl: input.artifactUrl,
          summary: input.summary,
        });
      } else {
        body = JSON.stringify({
          ...base,
          decision: input.decision,
          note: input.note,
        });
      }
      return hostedJson(
        "/api/agent-tasks/decide",
        `${input.decision} the agent task`,
        agentTaskResponseSchema,
        body,
      );
    },
  }),
} as const;
