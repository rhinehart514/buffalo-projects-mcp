import { TEAM_FORMULA_FIELDS, teamCellValueSchema } from "@buffalo/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { content } from "./format.js";
import { call, jsonSchema, projectIdInputSchema, type Json } from "./hosted.js";

/**
 * A person's Teams (docs/product.md, 12/14): read a team's table and write in
 * its value columns. Needs a key with the team scope (signing in grants it).
 * An agent never starts a team, invites anyone or changes who is on one.
 */

export const TEAM_TOOL_NAMES = ["buffalo.team", "buffalo.column"] as const;

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u);

const teamIdSchema = idSchema.describe(
  "The team's id: teams[].id from buffalo.team called without one.",
);

/** The table, trimmed to what an agent acts on: each project's measures as numbers, not chart arrays. */
const tableSchema = z.looseObject({
  rows: z.array(
    z.looseObject({
      project: z.json(),
      measures: z.json(),
      cells: z.json(),
      readings: z.looseObject({
        focus: z.string(),
        quiet: z.boolean(),
        connected: z.json(),
        lastEvidenceAt: z.string().nullable(),
        weekEvents: z.json(),
        measures: z.looseObject({ weekDays: z.json() }),
        health: z
          .looseObject({ stage: z.json(), score: z.json(), urgent: z.json() })
          .optional(),
      }),
    }),
  ),
});

function compact(raw: Json): Json {
  const parsed = tableSchema.safeParse(raw);
  if (!parsed.success) {
    return raw;
  }
  return jsonSchema.parse({
    ...parsed.data,
    rows: parsed.data.rows.map((row) => ({
      project: row.project,
      focus: row.readings.focus,
      quiet: row.readings.quiet,
      connected: row.readings.connected,
      lastEvidenceAt: row.readings.lastEvidenceAt,
      // A standup from one call: where it stands and what costs it most.
      stage: row.readings.health?.stage ?? null,
      health: row.readings.health
        ? {
            score: row.readings.health.score,
            urgent: row.readings.health.urgent,
          }
        : null,
      measures: row.measures,
      weekDays: row.readings.measures.weekDays,
      weekEvents: row.readings.weekEvents,
      cells: row.cells,
    })),
  });
}

const FIELDS = Object.keys(TEAM_FORMULA_FIELDS).join(", ");

export function registerTeamTools(server: McpServer): void {
  server.registerTool(
    "buffalo.team",
    {
      title: "Read your teams, or one team's table",
      description: `Without teamId: the teams your person is on (teams[].id, name, role). With teamId: the team's table. rows: each project in the team with focus (one plain fact), quiet (14+ days without progress), stage, health (score 0-100 and urgent: at most three facts costing it most, most urgent first), measures (${FIELDS}; read only from evidence its connected sources wrote, never typed), weekDays and weekEvents over twelve weeks (oldest first), and cells: one per column, a formula's computed value, or a value someone wrote with who wrote it (by.kind person or agent, by.name). columns: the team's columns (kind value: written by people and agents; kind formula: computed from the measures). readings: how many projects the team is really working on (1 ÷ Σ share², from days with progress and from raw activity, now and per week) and where its days went (each project's share of days with progress). groupings: saved views; pass grouping to get view.groups, each a list of projectIds in the view's order. For a standup, this and buffalo.handoffs (counts per projectId, what waits on whom) are enough: open one project with buffalo.project only to go deeper. Nothing here measures a person. Needs the team scope.`,
      inputSchema: {
        teamId: teamIdSchema.optional(),
        grouping: idSchema
          .describe("A saved view's id: groupings[].id from the table.")
          .optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ teamId, grouping }) => {
      if (!teamId) {
        return content(await call("/api/teams", "read your teams"));
      }
      const path = `/api/teams/${encodeURIComponent(teamId)}${
        grouping ? `?grouping=${encodeURIComponent(grouping)}` : ""
      }`;
      return content(compact(await call(path, "read the team")));
    },
  );
  server.registerTool(
    "buffalo.column",
    {
      title: "Write a value in a team's column",
      description:
        "Write one value in one of a team's value columns for one project in the team: a number, text or true/false, matching the column's valueType; null clears it. It shows as yours, with your person's name, and is never charted or read by a formula: write only what you can stand behind. Formula columns compute themselves. Only a signed-in person adds columns, starts a team or changes who is on it. Needs the team scope.",
      inputSchema: {
        teamId: teamIdSchema,
        columnId: idSchema.describe(
          "The column's id: columns[].id from buffalo.team with this teamId.",
        ),
        projectId: projectIdInputSchema.describe(
          "The project's id: rows[].project.id from buffalo.team with this teamId.",
        ),
        value: teamCellValueSchema.nullable(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ teamId, columnId, projectId, value }) =>
      content(
        await call(
          `/api/teams/${encodeURIComponent(teamId)}/values`,
          "write the value",
          {
            method: "PUT",
            body: JSON.stringify({ columnId, projectId, value }),
          },
        ),
      ),
  );
}
