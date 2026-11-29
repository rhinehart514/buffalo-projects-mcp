import type { VelocityBuilder } from "@buffalo/schema";
import { createHash } from "node:crypto";
import { localDateString } from "@buffalo/projectmd";
import { z } from "zod";

import { hostedFetch, maybeHostedReadConfig } from "./hosted.js";
import { saveWorkInputSchema } from "./schemas.js";

export function stableWorkOperationId(
  input: z.infer<typeof saveWorkInputSchema>,
) {
  if (input.operationId?.trim()) {
    return input.operationId.trim();
  }
  const day = localDateString();
  const stable = [
    "mcp",
    day,
    input.projectId ?? "unlinked",
    input.title.trim(),
    input.note?.trim() ?? "",
    input.sourceUrl ?? "",
  ].join("\n");
  return `mcp:${createHash("sha256").update(stable).digest("hex").slice(0, 24)}`;
}

export type WorkSourceBucket = "github" | "mcp" | "cli" | "agent" | "manual";

export function sourceBucket(source: string | undefined): WorkSourceBucket {
  if (source === "github_commit" || source === "github_release") {
    return "github";
  }
  if (source === "mcp" || source === "cli" || source === "agent") {
    return source;
  }
  return "manual";
}

export interface VelocityWorkEntry {
  readonly id?: unknown;
  readonly title?: unknown;
  readonly source?: unknown;
  readonly projectId?: unknown;
  readonly visibility?: unknown;
  readonly dateKey?: unknown;
  readonly occurredAt?: unknown;
  readonly createdAt?: unknown;
}

interface SourceCounts {
  github: number;
  mcp: number;
  cli: number;
  agent: number;
  manual: number;
}

interface BuilderResponse {
  builder?: {
    name?: unknown;
    handle?: unknown;
    oneLiner?: unknown;
  } | null;
}

interface VouchCountResponse {
  count?: unknown;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isNonnegativeInteger(value: unknown): value is number {
  return isNumber(value) && Number.isInteger(value) && value >= 0;
}

function trimmedText<T>(value: T): string | undefined {
  return isString(value) && value.trim() ? value.trim() : undefined;
}

function entryDate<T>(value: T): Date | null {
  if (value instanceof Date) {
    return value;
  }
  if (isString(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (isRecord(value) && "seconds" in value) {
    const seconds = Number(value["seconds"]);
    return Number.isFinite(seconds) ? new Date(seconds * 1000) : null;
  }
  return null;
}

export function summarizeVelocity(
  entries: readonly VelocityWorkEntry[],
  days: number,
) {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const recent = entries.filter((entry) => {
    const date =
      entryDate(entry["occurredAt"]) ?? entryDate(entry["createdAt"]);
    return date ? date.getTime() >= cutoff : true;
  });
  const bySource: SourceCounts = {
    github: 0,
    mcp: 0,
    cli: 0,
    agent: 0,
    manual: 0,
  };
  const byDay: Record<string, number> = {};
  for (const entry of recent) {
    const bucket = sourceBucket(
      isString(entry.source) ? entry.source : undefined,
    );
    bySource[bucket] = (bySource[bucket] ?? 0) + 1;
    const date = isString(entry.dateKey)
      ? entry.dateKey
      : (entryDate(entry.occurredAt) ?? entryDate(entry.createdAt))
          ?.toISOString()
          .slice(0, 10);
    if (date) {
      byDay[date] = (byDay[date] ?? 0) + 1;
    }
  }
  const activeDays = Object.keys(byDay).length;
  return {
    days,
    totalEntries: recent.length,
    activeDays,
    averagePerActiveDay: activeDays
      ? Number((recent.length / activeDays).toFixed(2))
      : 0,
    bySource,
    byDay,
    latest: recent.slice(0, 5).map((entry) => ({
      id: entry["id"],
      title: entry["title"],
      source: entry["source"],
      projectId: entry["projectId"],
      visibility: entry["visibility"],
      dateKey: entry["dateKey"],
    })),
  };
}

/**
 * Best-effort builder identity for the velocity result (and its rendered
 * profile card). Reads the authenticated builder + vouch list from the
 * hosted API; on any failure returns null and the velocity summary ships
 * without identity. Only fields that actually exist are included — the
 * profile card renders missing fields as nothing.
 */
export async function fetchVelocityBuilder() {
  const config = maybeHostedReadConfig();
  if (!config) {
    return null;
  }
  const host = config.baseUrl.replace(/\/+$/g, "");
  try {
    const [meResponse, vouchesResponse] = await Promise.all([
      hostedFetch("/api/builder/me"),
      hostedFetch("/api/builder/me/vouches?view=count"),
    ]);
    if (!meResponse.ok) {
      return null;
    }
    const me: BuilderResponse = await meResponse.json();
    if (!me.builder) {
      return null;
    }
    const name = trimmedText(me.builder.name);
    const handle = trimmedText(me.builder.handle);
    const headline = trimmedText(me.builder.oneLiner);
    let vouchCount: number | undefined;
    if (vouchesResponse.ok) {
      const data: VouchCountResponse = await vouchesResponse.json();
      if (isNonnegativeInteger(data.count)) {
        vouchCount = data.count;
      }
    }
    if (!name && !handle && !headline && vouchCount === undefined) {
      return null;
    }
    const builder: VelocityBuilder = {};
    if (name) {
      builder.name = name;
    }
    if (handle) {
      builder.handle = handle;
      builder.profileUrl = `${host}/b/${handle}`;
    }
    if (headline) {
      builder.headline = headline;
    }
    if (vouchCount !== undefined) {
      builder.vouchCount = vouchCount;
    }
    return builder;
  } catch {
    return null;
  }
}
