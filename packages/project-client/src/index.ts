import { hostedRequestError } from "./hosted.js";
import { recordProjectSchema } from "@buffalo/schema";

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
const projectSummarySchema = recordProjectSchema
  .pick({
    id: true,
    name: true,
    line: true,
    status: true,
    visibility: true,
    updatedAt: true,
  })
  .strip();
type ProjectSummary = ReturnType<typeof projectSummarySchema.parse>;

const emptyAnswer = recordProjectSchema.pick({}).strip();
const portfolioSchema = emptyAnswer.extend({
  projects: emptyAnswer.extend({ project: projectSummarySchema }).array(),
});
const oneProjectSchema = emptyAnswer.extend({ project: projectSummarySchema });

interface ProjectReader {
  list(): Promise<ProjectSummary[]>;
  get(projectId: string): Promise<ProjectSummary | null>;
}

/**
 * Authenticated reads of the project record (`/api/projects`) for the CLI.
 * A session or any Buffalo key works.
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
