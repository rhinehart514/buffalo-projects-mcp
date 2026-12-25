import { z } from "zod";

const count = z.number().int().min(0);

/**
 * What is kept about a person, counted in full: the one statement that
 * settings (what deleting would remove) and buffalo.account ("what do you
 * know about me?") both read. A line added here doesn't compile until the
 * site counts it and the account tool says what it is.
 */
export const accountKeptSchema = z.object({
  /** Projects nobody else is on, which deleting the account deletes. */
  projectsDeleted: count,
  /** Projects shared with others, which it only leaves. */
  projectsLeft: count,
  teamsDeleted: count,
  teamsLeft: count,
  /** Keys that still work. */
  agentKeys: count,
  /** Calls in the log of what their agents did. */
  agentCalls: count,
  /** Handoffs they or their agents finished. */
  finishedHandoffs: count,
  /** Dated photos they added to projects. */
  photos: count,
  savedItems: count,
  savedSearches: count,
  /** Jobs whose apply link they opened. */
  applications: count,
  /** Nights they said they're going to or went to. */
  nights: count,
  follows: count,
  /** Requests to keep an Organization's page, pending or answered. */
  organizationRequests: count,
  shareLinks: count,
  /** Orders sent to an order page they opened, with who sent them. */
  orders: count,
  /** What came back from someone they asked, noted on a project. */
  scoutAnswers: count,
  /** Tuesday night updates and old email alerts, kept by address. */
  emailSignups: count,
  /** Sign-in links sent to the address and not yet used. */
  signInLinks: count,
});
export type AccountKept = z.infer<typeof accountKeptSchema>;
