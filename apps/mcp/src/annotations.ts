/**
 * What each kind of buffalo.* tool does, in the hints clients read. Every
 * hint is stated: a client that finds one missing assumes the worst (a tool
 * that may destroy things and reach anywhere) and asks the person about a
 * plain read.
 */

/** Reads the person's own record and nothing else. */
export const READS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Writes to the record; sending the same thing twice changes nothing more. */
export const WRITES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Writes, and reaches outside it: reads an address, or makes a link anyone can open. */
export const WRITES_OUTSIDE = { ...WRITES, openWorldHint: true } as const;
