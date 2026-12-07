import { z } from "zod";

import { recordStageSchema, sourceKindSchema } from "./projectRecord";

/**
 * Proof: what a public Project's record shows, as a statement any agent can
 * check without asking anyone. Every piece of evidence names the source it
 * came from and how to look again; simulated checks never count. The
 * statement carries a sha256 over its canonical JSON, so a verifier can tell
 * the copy it holds is the one the record served.
 */

export const PROOF_VERSION = 1;

/** How a verifier looks again for itself, or why it can't. */
export const proofRecheckSchema = z
  .object({
    /** The address to open; null when only the owner's own account can show it. */
    url: z.string().url().nullable(),
    /** What the verifier should find there. */
    expect: z.string().min(1).max(300),
  })
  .strict();
export type ProofRecheck = z.infer<typeof proofRecheckSchema>;

export const proofEvidenceSchema = z
  .object({
    id: z.string().min(1).max(128),
    kind: z.string().min(1).max(40),
    title: z.string().min(1).max(280),
    at: z.string().datetime(),
    /** The source it came from; null for a line the owners published themselves. */
    source: z
      .object({
        kind: sourceKindSchema,
        label: z.string().min(1).max(120),
        url: z.string().nullable(),
      })
      .strict()
      .nullable(),
    /**
     * Who stands behind it: the connected source's own adapter, the record's
     * own check of the site, or the owners (their published words, never a
     * stage). Writes by people or agents that merely name a source are owners'
     * words at most, and only when published.
     */
    from: z.enum(["source", "check", "owners"]),
    /** The stage this piece of evidence reaches on its own; always null for the owners' words. */
    reaches: recordStageSchema.nullable(),
    recheck: proofRecheckSchema,
  })
  .strict()
  .refine((item) => item.from !== "owners" || item.reaches === null, {
    message: "The owners' own words never reach a stage",
    path: ["reaches"],
  });
export type ProofEvidence = z.infer<typeof proofEvidenceSchema>;

export const proofStatementSchema = z
  .object({
    version: z.literal(PROOF_VERSION),
    project: z
      .object({
        id: z.string().min(1).max(128),
        name: z.string().min(1).max(120),
        line: z.string().max(240),
      })
      .strict(),
    /** The stage public evidence alone supports: never more than the record's own. */
    stage: recordStageSchema,
    /** Newest first. */
    evidence: z.array(proofEvidenceSchema).max(100),
    /** When the newest evidence it includes was recorded (or the project last changed). */
    asOf: z.string().datetime(),
    /** Where to fetch this statement again. */
    url: z.string().url(),
  })
  .strict();
export type ProofStatement = z.infer<typeof proofStatementSchema>;

export const signedProofSchema = z
  .object({
    statement: proofStatementSchema,
    /** sha256, hex, of canonicalJson(statement). */
    hash: z.string().regex(/^[a-f0-9]{64}$/u),
    howToVerify: z.string(),
  })
  .strict();
export type SignedProof = z.infer<typeof signedProofSchema>;

/** What the owners see: the proof as served, and what it leaves out and why. */
export const proofPreviewSchema = z
  .object({
    /** Whether anyone outside can read it now: the project is public and public pages are open. */
    shown: z.boolean(),
    /** Why it isn't shown, in the owner's terms; null when it is. */
    hiddenBecause: z.string().nullable(),
    proof: signedProofSchema,
    /** The record's own stage, which may be ahead of what public evidence supports. */
    recordStage: recordStageSchema,
    withheld: z
      .array(
        z
          .object({
            reason: z.enum(["private-source", "simulated", "unpublished"]),
            count: z.number().int().min(0),
          })
          .strict(),
      )
      .max(3),
  })
  .strict();
export type ProofPreview = z.infer<typeof proofPreviewSchema>;

/** A value as JSON holds it. */
export type CanonicalValue =
  | string
  | number
  | boolean
  | null
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue | undefined };

/**
 * One JSON spelling for one value: object keys sorted, no spaces, missing
 * keys left out. The hash is taken over this, so any verifier in any language
 * can recompute it.
 */
export function canonicalJson(value: CanonicalValue): string {
  if (value === null || !(value instanceof Object)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item: CanonicalValue) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value)
    .flatMap(([key, item]): [string, CanonicalValue][] =>
      item === undefined ? [] : [[key, item]],
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}

export const PROOF_HOW_TO_VERIFY =
  "Recompute sha256 over the statement serialized with sorted object keys and no whitespace; it must equal `hash`. Then open each evidence item's recheck.url and confirm what recheck.expect says. Simulated checks are never included, and only sources the owners chose to count publicly are.";

/**
 * The record's job that files a reply to a published Ask. What it files was
 * written by someone outside the project: a person reads it, and no agent's
 * prompt ever carries it.
 */
export const ASK_REPLY_JOB = "ask-replies";

/** An owner or their agent asking for outside help on one open item. */
export const recordAskDraftSchema = z
  .object({
    loopId: z.string().min(1).max(128),
    title: z.string().trim().min(1).max(160).optional(),
    text: z.string().trim().min(1).max(2000).optional(),
    /** Who they hope to reach, in their words. */
    reach: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict();
export type RecordAskDraft = z.infer<typeof recordAskDraftSchema>;

export const recordAskDraftedSchema = z
  .object({
    askId: z.string(),
    publication: z.enum(["draft", "published", "withdrawn"]),
    title: z.string(),
    /** Where a person reads it over and publishes it, in person. */
    publishAt: z.string(),
  })
  .strict();
export type RecordAskDrafted = z.infer<typeof recordAskDraftedSchema>;
