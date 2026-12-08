import {
  candidateToProjectInput,
  createdProjectId,
  createProjectRequest,
  createScanIgnoreClient,
  hostedRequestError,
  httpTimeoutMs,
} from "@buffalo/project-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { content, evidenceInput } from "./format.js";
import {
  draftProject,
  suggestEvidence,
  type DraftProjectInput,
} from "@buffalo/core/projects";
import { scanCodebase } from "@buffalo/scanner";
import { z } from "zod";

import {
  authStatus,
  hostedProjectRepository,
  hostedReadConfig,
} from "./hosted.js";
import { realScanRoot, redactedRootLabel } from "./security.js";
import {
  addProjectsInputSchema,
  authStatusInputSchema,
  buildEvidenceGraphInputSchema,
  buildResumeBriefInputSchema,
  findProjectsInputSchema,
  draftProjectInputSchema,
  suggestEvidenceInputSchema,
  getProjectInputSchema,
  hostedReadInputSchema,
  ignoreProjectsInputSchema,
  previewProjectWritesInputSchema,
  scanRepoInputSchema,
} from "./schemas.js";
import {
  existingProjectSignals,
  findMachineProjects,
  projectWritePreview,
  readRemoteIgnoreKeys,
} from "./discovery.js";
import { buildResumeBrief } from "./discoveryBrief.js";
import { buildEvidenceGraph } from "./discoveryEvidence.js";

interface IgnoreKeysResponse {
  keys: string[];
}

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
      "Check whether Buffalo MCP has a connected Builder account for owner-authorized Project reads and writes, and return setup instructions without exposing credentials to model input.",
    handler: (input: z.infer<typeof authStatusInputSchema>) =>
      authStatus(input),
  }),
  "buffalo.draft_project": defineTool({
    name: "buffalo.draft_project",
    title: "Draft Buffalo Project",
    schema: draftProjectInputSchema,
    summary: (result) =>
      `✓ drafted "${result.project?.title ?? "your project"}" (${result.project?.templateType ?? "generic"} template). Show it to the Builder. Preview the exact Project fields and create it only after explicit approval.`,
    description:
      "Create a structured Buffalo Project draft from a conversational description and optional context. The draft is not a persisted Project.",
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
      `Preview ready: ${result.count} private Project(s), no local paths or file contents included.`,
    description:
      "Show exactly what project fields would be sent to Buffalo before calling buffalo.add_projects. Redacts local filesystem paths and confirms file contents/secrets are not sent.",
    handler: (input: z.infer<typeof previewProjectWritesInputSchema>) =>
      projectWritePreview(input.projects),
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
        .map((created) => `  • ${created.title} (${created.projectId})`)
        .join("\n");
      return `Added ${result.created.length} Project(s); ${result.failed.length} failed. New projects are private until an owner changes that.\n${lines}`;
    },
    description:
      "Create chosen scan candidates as private Buffalo projects: each one's title becomes the project's name and its description the one-line summary. Adding the same candidate again returns the project already made. Returns the new project ids. Requires a server-configured Buffalo account connection.",
    handler: async (input: z.infer<typeof addProjectsInputSchema>) => {
      const created: { title: string; projectId: string }[] = [];
      const failed: { title: string; error: string }[] = [];
      for (const project of input.projects) {
        try {
          const response = await createProjectRequest(
            {
              ...hostedReadConfig(),
              timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
            },
            candidateToProjectInput({
              title: project.title,
              summary: project.description ?? "",
              key: project.sourceKey ?? `mcp:${project.title}`,
            }),
          );
          if (!response.ok) {
            const detail = await response.text().catch(() => "");
            throw hostedRequestError(
              response,
              `create "${project.title}"`,
              detail || undefined,
            );
          }
          created.push({
            title: project.title,
            projectId: await createdProjectId(response),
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
} as const;
