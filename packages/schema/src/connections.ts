import { z } from "zod";

/** The outside systems that can post true numbers into a project. */
export const connectionProviderSchema = z.enum(["vercel", "stripe"]);
export type ConnectionProvider = z.infer<typeof connectionProviderSchema>;

export const CONNECTION_NAMES: Record<ConnectionProvider, string> = {
  vercel: "Vercel",
  stripe: "Stripe",
};

/**
 * Which of the person's projects an outside thing belongs to. `external` is
 * the provider's own id for it (a Vercel project id) and is empty for Stripe,
 * which has one account and so one mapping.
 */
export const connectionMappingSchema = z.object({
  external: z.string().max(128).default(""),
  /** The provider's name for it, to show beside the choice. */
  name: z.string().trim().max(120).default(""),
  /** The person's project it posts into: its id on the Grid (owner/repo). */
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
});
export type ConnectionMapping = z.infer<typeof connectionMappingSchema>;

/** What a read said went wrong, in words fit for the person. Never the key. */
export const connectionErrorSchema = z.object({
  at: z.string().datetime(),
  message: z.string().max(300),
});

/**
 * A connection as the client may see it: everything except the credential.
 * The stored record adds `sealed` (the encrypted credential), which no
 * response carries.
 */
export const connectionViewSchema = z.object({
  id: z.string().min(1),
  provider: connectionProviderSchema,
  label: z.string().trim().min(1).max(60),
  /** A reminder of which key this is: its kind and last four characters. */
  hint: z.string().max(40),
  /** Vercel only: the team the token reads, when it is not the personal account. */
  teamId: z.string().max(64).optional(),
  mappings: z.array(connectionMappingSchema).max(40).default([]),
  connectedAt: z.string().datetime(),
  lastReadAt: z.string().datetime().nullable().default(null),
  /** How many results the last read posted. */
  lastResultCount: z.number().int().min(0).default(0),
  lastError: connectionErrorSchema.nullable().default(null),
});
export type ConnectionView = z.infer<typeof connectionViewSchema>;

/** Who may see a connection's column beyond the owner and their team. */
export const columnSharingSchema = z.enum(["team", "link"]);
export type ColumnSharing = z.infer<typeof columnSharingSchema>;

/** The result columns connections post, so every writer and reader agrees. */
export const CONNECTION_COLUMNS = [
  { key: "stripe-revenue", label: "Revenue", provider: "stripe" },
  { key: "stripe-customers", label: "Customers", provider: "stripe" },
  { key: "stripe-mrr", label: "MRR", provider: "stripe" },
  { key: "vercel-visitors", label: "Visitors", provider: "vercel" },
  { key: "vercel-deploy", label: "Deploy", provider: "vercel" },
  { key: "vercel-failed", label: "Failed deploys", provider: "vercel" },
] as const;
