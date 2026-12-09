import { hostedRequestError } from "@buffalo/project-client";
import { z } from "zod";

import { hostedFetch } from "./hosted.js";

/**
 * How the record's tools reach the hosted record under the brief they read.
 * Its own module so every tool group can use it without importing recordTools.
 */

/** The header every write carries: the brief version this session last read. */
const BRIEF_HEADER = "x-buffalo-brief";

export const jsonSchema = z.json();
export type Json = z.infer<typeof jsonSchema>;

export async function call(
  path: string,
  action: string,
  init: { method?: string; body?: string; brief?: number } = {},
): Promise<Json> {
  const response = await send(path, init);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

export function send(
  path: string,
  init: { method?: string; body?: string; brief?: number },
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.body) {
    headers["content-type"] = "application/json";
  }
  if (init.brief !== undefined) {
    headers[BRIEF_HEADER] = String(init.brief);
  }
  const request: RequestInit = { headers };
  if (init.method) {
    request.method = init.method;
  }
  if (init.body) {
    request.body = init.body;
  }
  return hostedFetch(path, request);
}

const briefResponseSchema = z.looseObject({
  version: z.number().int(),
  markdown: z.string(),
});

/**
 * The brief versions this session has read, per project. A write goes out
 * under the version read; when the brief moved on, the record refuses it and
 * the agent gets the new brief instead of a silent retry.
 */
export class BriefMemory {
  private readonly versions = new Map<string, number>();

  /**
   * Stateless (the hosted route): nothing survives between requests, so a
   * write must say which brief it was made under. Fetching the latest version
   * just before writing would accept work done under rules that changed.
   */
  constructor(private readonly stateless = false) {}

  /** The version the agent says it read, sent with a stateless write. */
  remember(projectId: string, version: number): void {
    this.versions.set(projectId, version);
  }

  async read(
    projectId: string,
  ): Promise<{ version: number; markdown: string }> {
    const brief = briefResponseSchema.parse(
      await call(`/api/projects/${projectId}/brief`, "read the brief"),
    );
    this.versions.set(projectId, brief.version);
    return { version: brief.version, markdown: brief.markdown };
  }

  async write(
    projectId: string,
    path: string,
    action: string,
    init: { method: string; body: string },
  ): Promise<Json> {
    const remembered = this.versions.get(projectId);
    if (remembered === undefined && this.stateless) {
      return {
        written: false,
        why: "This connection keeps no session, so a write must carry the briefVersion it was made under. Read the project with buffalo.project, then send its briefVersion with this call. Nothing was written.",
      };
    }
    const known = remembered ?? (await this.read(projectId)).version;
    const response = await send(path, { ...init, brief: known });
    if (response.status === 409) {
      const detail = await response.text().catch(() => "");
      if (/brief changed/iu.test(detail)) {
        const fresh = await this.read(projectId);
        return {
          written: false,
          why: `The brief changed while you worked (v${known} to v${fresh.version}). Nothing was written. Read the brief below, check your work still fits it, then try again.`,
          briefVersion: fresh.version,
          brief: fresh.markdown,
        };
      }
      throw hostedRequestError(response, action, detail || undefined);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw hostedRequestError(response, action, detail || undefined);
    }
    return jsonSchema.parse(await response.json());
  }
}

/** What a stateless write carries: the brief version it was made under. */
export const briefVersionInputSchema = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe(
    "The briefVersion buffalo.project returned for this project. This connection keeps no session, so a write without it is refused.",
  );

const recordIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

/** A project id, described so an agent knows where to get one. */
export const projectIdInputSchema = recordIdSchema.describe(
  "The project's id: projects[].project.id from buffalo.portfolio.",
);

/** An open item's id, described so an agent knows where to get one. */
export const loopIdInputSchema = recordIdSchema.describe(
  "An open item's id: from buffalo.project (record.openLoops[].id) or buffalo.inbox.",
);
