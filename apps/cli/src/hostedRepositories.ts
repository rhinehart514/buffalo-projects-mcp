import { hostedRequestError } from "@buffalo/project-client";
import {
  type ProjectMarkdownSyncRepository,
  type ProjectRemoteSnapshot,
} from "@buffalo/core/sync";
import { isString, projectFileAsksNoteSchema } from "@buffalo/schema";
import { boundedFetch } from "@buffalo/project-client";
export interface HttpProjectSyncRepositoryOptions {
  baseUrl: string;
  projectId: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface HostedProjectWire {
  markdown?: unknown;
  hash?: unknown;
  url?: unknown;
  updatedAt?: unknown;
  asks?: unknown;
}

interface HostedSyncHeaders extends Record<string, string> {
  "content-type": string;
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "");
}

function projectSyncEndpoint(baseUrl: string, projectId: string): string {
  return `${baseUrl.replace(/\/+$/g, "")}/api/buffalo/projects/${encodeURIComponent(
    projectId,
  )}/project-md`;
}

function snapshotFromJson(data: HostedProjectWire): ProjectRemoteSnapshot {
  const markdown = data["markdown"];
  const hash = data["hash"];

  if (!isString(markdown) || !isString(hash)) {
    throw new Error("Hosted sync response did not include markdown and hash.");
  }

  const asks = projectFileAsksNoteSchema.safeParse(data["asks"]);
  const snapshot: ProjectRemoteSnapshot = {
    markdown,
    hash,
    url: isString(data["url"]) ? data["url"] : undefined,
    updatedAt: isString(data["updatedAt"]) ? data["updatedAt"] : undefined,
  };
  if (asks.success) {
    snapshot.asks = asks.data;
  }
  return snapshot;
}

export function createHttpProjectSyncRepository(
  options: HttpProjectSyncRepositoryOptions,
): ProjectMarkdownSyncRepository {
  const endpoint = projectSyncEndpoint(
    options.baseUrl,
    trimSlashes(options.projectId),
  );
  const headers: HostedSyncHeaders = {
    "content-type": "application/json",
  };
  if (options.token) headers["authorization"] = `Bearer ${options.token}`;

  return {
    async read() {
      const response = await boundedFetch(
        endpoint,
        { method: "GET", headers },
        { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
      );

      if (response.status === 404) {
        return null;
      }

      if (!response.ok) {
        throw hostedRequestError(response, "read the hosted project markdown");
      }

      const data: HostedProjectWire = await response.json();
      return snapshotFromJson(data);
    },

    async write(markdown, writeOptions = {}) {
      const response = await boundedFetch(
        endpoint,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({
            markdown,
            force: writeOptions.force === true,
            lastPulledHash: writeOptions.lastPulledHash ?? null,
          }),
        },
        { fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs },
      );

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw hostedRequestError(
          response,
          "write the hosted project markdown",
          body || undefined,
        );
      }

      const data: HostedProjectWire = await response.json();
      return snapshotFromJson(data);
    },
  };
}
