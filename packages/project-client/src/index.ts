import { hostedRequestError } from "./hosted.js";
import type { ProjectReadRepository } from "@buffalo/core/sync";
import {
  projectResponseSchema,
  projectsResponseSchema,
  type Project,
} from "@buffalo/schema";

export interface HttpProjectReadRepositoryOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export { HostedRequestError, hostedRequestError } from "./hosted.js";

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

function projectReadEndpoint(baseUrl: string, projectId?: string): string {
  const root = `${baseUrl.replace(/\/+$/g, "")}/api/builder/projects`;

  return projectId ? `${root}/${encodeURIComponent(projectId)}` : root;
}

/**
 * Authenticated Project reads shared by the published CLI and MCP adapters.
 * The response schemas are the adapter boundary: malformed or private-only
 * fields never become trusted Project data just because the server returned
 * them.
 */
export function createHttpProjectReadRepository(
  options: HttpProjectReadRepositoryOptions,
): ProjectReadRepository {
  const fetcher = createAuthenticatedFetch(options);
  const headers = new Headers({ "content-type": "application/json" });
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);

  return {
    async list(): Promise<Project[]> {
      const response = await fetcher(projectReadEndpoint(options.baseUrl), {
        method: "GET",
        headers,
      });

      if (!response.ok) {
        throw hostedRequestError(response, "list your Buffalo projects");
      }

      return projectsResponseSchema.parse(await response.json()).projects;
    },

    async get(projectId): Promise<Project | null> {
      const response = await fetcher(
        projectReadEndpoint(options.baseUrl, trimSlashes(projectId)),
        {
          method: "GET",
          headers,
        },
      );

      if (response.status === 404) {
        return null;
      }

      if (!response.ok) {
        throw hostedRequestError(response, "read this Buffalo project");
      }

      return projectResponseSchema.parse(await response.json()).project;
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

export function candidateToProjectInput(candidate: DiscoveredProject) {
  const body = {
    title: candidate.title.slice(0, 500),
    description: candidate.summary.slice(0, 2000),
    privacy: "link" as const,
    primarySkills: candidate.skills.slice(0, 8),
    evidenceBindings: {
      customUrls: candidate.evidenceUrls
        .filter((value) => /^https?:\/\//i.test(value))
        .slice(0, 10),
    },
  };
  return candidate.githubRepoUrl
    ? { ...body, githubRepoUrl: candidate.githubRepoUrl }
    : body;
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

export async function retryProjectModelChange<Current, Result>(
  read: () => Promise<Current>,
  write: (current: Current) => Promise<Result>,
  isConflict: (result: Result) => boolean,
): Promise<{ result: Result; attempts: number }> {
  for (let attempts = 1; ; attempts += 1) {
    const result = await write(await read());
    if (attempts < 2 && isConflict(result)) continue;
    return { result, attempts };
  }
}

export function createProjectRequest(
  options: HttpProjectReadRepositoryOptions,
  body: string,
  operationId?: string,
): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  if (operationId) headers.set("Idempotency-Key", operationId);
  return createAuthenticatedFetch(options)("/api/builder/projects", {
    method: "POST",
    headers,
    body,
  });
}

export function projectScanSignals(
  projects: Pick<Project, "title" | "githubRepoUrl">[],
) {
  return {
    existingRepoUrls: projects
      .map((project) => project.githubRepoUrl)
      .filter((url): url is string => Boolean(url)),
    existingTitles: projects.map((project) => project.title),
  };
}
