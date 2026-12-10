import { z } from "zod";

import { checkKeySchema } from "./projectImport";

// Agent skills: the Claude Code skills and scripts a builder's agents can run.
// A person's own skills ("React") are a different thing, in `skills`.
// Only the name and one line cross the wire, never a skill's body.

/** Where a skill lives: the person's own folders, or one repository's .claude/skills. */
export const agentSkillSourceSchema = z
  .string()
  .trim()
  .regex(/^(personal|repo:[\w.-]+\/[\w.-]+)$/);
export type AgentSkillSource = z.infer<typeof agentSkillSourceSchema>;

export const agentSkillSchema = z.object({
  name: z.string().trim().min(1).max(80),
  /** The skill's own one-line description, as its SKILL.md frontmatter says. */
  description: z.string().trim().max(240).default(""),
  /** A short stable hash of the description, so a change is visible without the text. */
  hash: z.string().regex(/^[0-9a-f]{12}$/),
  /** The result keys it posts, when it says so: each becomes a column. */
  posts: z.array(checkKeySchema).max(10).default([]),
});
export type AgentSkill = z.infer<typeof agentSkillSchema>;

/**
 * What `GET /api/projects/crew` says about agents, as the CLI's `skills list`
 * reads it: each agent on your projects, by its key's name, and the skills it
 * reported from its own key.
 */
export const crewAgentSkillsSchema = z.looseObject({
  agents: z.array(
    z.looseObject({
      label: z.string(),
      lastUsedAt: z.string().nullable(),
      skills: z.array(
        z.looseObject({ name: z.string(), description: z.string() }),
      ),
    }),
  ),
  error: z.string().optional(),
});
