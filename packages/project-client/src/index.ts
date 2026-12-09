import { hostedRequestError } from "./hosted.js";
import { RECORD_LIMITS, recordProjectSchema } from "@buffalo/schema";

export interface HttpProjectReadRepositoryOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export {
  type HostedFailureKind,
  HostedRequestError,
  hostedRequestError,
} from "./hosted.js";

export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;

export function httpTimeoutMs(configured?: string): number {
  const parsed = Number.parseInt(configured ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_HTTP_TIMEOUT_MS;
}

interface BoundedFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function boundedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: BoundedFetchOptions = {},
): Promise<Response> {
  const deadline = AbortSignal.timeout(
    options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
  );
  const signal = init.signal
    ? AbortSignal.any([init.signal, deadline])
    : deadline;
  return (options.fetchImpl ?? fetch)(input, {
    ...init,
    redirect: "error",
    signal,
  });
}

export function createAuthenticatedFetch(
  options: HttpProjectReadRepositoryOptions,
) {
  const configured = new URL(options.baseUrl);
  if (
    (configured.protocol !== "https:" && configured.protocol !== "http:") ||
    configured.username ||
    configured.password
  ) {
    throw new Error(
      "BUFFALO_BASE_URL must be an HTTP(S) origin without credentials.",
    );
  }
  return (path: string, init: RequestInit = {}): Promise<Response> => {
    const target = new URL(path, `${configured.origin}/`);
    if (target.origin !== configured.origin) {
      throw new Error(
        "Hosted request path escaped the configured Buffalo origin.",
      );
    }
    const headers = new Headers(init.headers);
    if (options.token) headers.set("authorization", `Bearer ${options.token}`);
    return boundedFetch(target, { ...init, headers }, options);
  };
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "");
}

// The client has no zod of its own: it reads the record's answers with the
// schemas it shares, keeping only the fields its callers use.
export const projectSummarySchema = recordProjectSchema
  .pick({
    id: true,
    name: true,
    line: true,
    status: true,
    visibility: true,
    updatedAt: true,
  })
  .strip();
export type ProjectSummary = ReturnType<typeof projectSummarySchema.parse>;

const emptyAnswer = recordProjectSchema.pick({}).strip();
const portfolioSchema = emptyAnswer.extend({
  projects: emptyAnswer.extend({ project: projectSummarySchema }).array(),
});
const oneProjectSchema = emptyAnswer.extend({ project: projectSummarySchema });
const createdSchema = emptyAnswer.extend({
  project: recordProjectSchema.pick({ id: true }).strip(),
});

export interface ProjectReader {
  list(): Promise<ProjectSummary[]>;
  get(projectId: string): Promise<ProjectSummary | null>;
}

/**
 * Authenticated reads of the project record (`/api/projects`), shared by the
 * published CLI and MCP adapters. A session or any Buffalo key works.
 */
export function createHttpProjectReadRepository(
  options: HttpProjectReadRepositoryOptions,
): ProjectReader {
  const fetcher = createAuthenticatedFetch(options);

  return {
    async list() {
      const response = await fetcher("/api/projects", { method: "GET" });
      if (!response.ok) {
        throw hostedRequestError(response, "list your Buffalo projects");
      }
      return portfolioSchema
        .parse(await response.json())
        .projects.map((row) => row.project);
    },

    async get(projectId) {
      const response = await fetcher(
        `/api/projects/${encodeURIComponent(trimSlashes(projectId))}`,
        { method: "GET" },
      );
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw hostedRequestError(response, "read this Buffalo project");
      }
      return oneProjectSchema.parse(await response.json()).project;
    },
  };
}

interface DiscoveredProject {
  title: string;
  summary: string;
  resumeSummary?: string;
  skills: string[];
  evidenceUrls: string[];
  githubRepoUrl?: string;
  key: string;
}

/** What `POST /api/projects` takes: a name, a line, and an id that makes a retry safe. */
export interface ProjectCreateInput {
  name: string;
  line?: string;
  clientId?: string;
}

export function candidateToProjectInput(
  candidate: Pick<DiscoveredProject, "title" | "summary" | "key">,
): ProjectCreateInput {
  return {
    clientId: `scan:${candidate.key}`.slice(0, RECORD_LIMITS.clientId),
    name: candidate.title.trim().slice(0, RECORD_LIMITS.nameLength),
    line: candidate.summary.trim().slice(0, RECORD_LIMITS.lineLength),
  };
}

export function candidateToProjectPreview(candidate: DiscoveredProject) {
  return {
    title: candidate.title,
    description: candidate.resumeSummary ?? candidate.summary,
    primarySkills: candidate.skills,
    githubRepoUrl: candidate.githubRepoUrl,
    evidenceUrls: candidate.evidenceUrls,
    sourceKey: candidate.key,
  };
}

export function createScanIgnoreClient(
  options: HttpProjectReadRepositoryOptions,
) {
  const request = createAuthenticatedFetch(options);
  return {
    async read(): Promise<string[]> {
      try {
        const response = await request("/api/builder/me/scan-ignore");
        if (!response.ok) return [];
        const data: { keys?: unknown } = await response.json();
        return Array.isArray(data.keys)
          ? data.keys.filter((key): key is string => typeof key === "string")
          : [];
      } catch {
        return [];
      }
    },
    write(keys: string[]): Promise<Response> {
      return request("/api/builder/me/scan-ignore", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ keys }),
      });
    },
  };
}

/** `POST /api/projects`: answers 201 with `{ project }`; the same clientId returns the first. */
export function createProjectRequest(
  options: HttpProjectReadRepositoryOptions,
  input: ProjectCreateInput,
): Promise<Response> {
  return createAuthenticatedFetch(options)("/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** The created project's id from a `POST /api/projects` answer. */
export async function createdProjectId(response: Response): Promise<string> {
  return createdSchema.parse(await response.json()).project.id;
}

/** What a scan dedupes against: the names already in the record. */
export function projectScanSignals(projects: Pick<ProjectSummary, "name">[]): {
  existingRepoUrls: string[];
  existingTitles: string[];
} {
  return {
    existingRepoUrls: [],
    existingTitles: projects.map((project) => project.name),
  };
}
