import { randomUUID } from "node:crypto";

import {
  SIGNAL_LIMITS,
  signalCursorSchema,
  signalsResponseSchema,
  type RecordSignal,
  type SignalsResponse,
} from "@buffalo/schema";
import { hostedRequestError } from "@buffalo/project-client";
import {
  ResourceTemplate,
  type McpServer,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { content } from "./format.js";
import { hostedFetch, hostedReadConfig } from "./hosted.js";

/**
 * Event-driven agents. Signals are what just changed for this agent (work
 * handed to it, an answer to its request, a brief that moved). An agent can
 * block on them with buffalo.wait, subscribe to resources that update when
 * they arrive, and hold a request open until a person answers it.
 */

const INBOX_URI = "buffalo://inbox";
const PROJECT_URI = (projectId: string) => `buffalo://project/${projectId}`;
/** A little longer than the server holds a read open. */
const READ_GRACE_MS = 10_000;
const AFTER_FAILURE_MS = 5_000;

const jsonSchema = z.json();

async function readJson(path: string, action: string, timeoutMs?: number) {
  const response = await hostedFetch(path, {}, timeoutMs ? { timeoutMs } : {});
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

/** One long read: what changed after `since`, waiting up to `seconds` for it. */
export async function readSignals(
  since: string | undefined,
  seconds: number,
): Promise<SignalsResponse> {
  const query = new URLSearchParams({ wait: String(seconds) });
  if (since) {
    query.set("since", since);
  }
  return signalsResponseSchema.parse(
    await readJson(
      `/api/projects/signals?${query.toString()}`,
      "read signals",
      seconds * 1000 + READ_GRACE_MS,
    ),
  );
}

/** What each kind of news means for the agent hearing it. */
const NEXT: Readonly<Record<RecordSignal["kind"], string>> = {
  handed: "Work was handed to you: read buffalo.inbox and take it.",
  "request-opened": "An agent is asking a person to approve something.",
  "request-answered":
    "A person answered your request: go ahead only if it says Approved.",
  "brief-changed":
    "An owner changed this project's brief: read buffalo.project before writing again.",
  question: "A question waits for a person.",
  "came-back": "Work you wrote was finished or dropped.",
  "join-asked":
    "Someone asked to work on this project: only an owner, in person, says yes.",
  joined:
    "Someone new is on this project: they can be handed work and read its brief.",
  shipped:
    "A teammate shipped: read buffalo.project with since to see exactly what changed.",
  "check-failed":
    "A real check that passed now fails: read buffalo.project with since, and take or hand the fix.",
  "check-fixed": "A check that failed passes again.",
  quiet:
    "Nothing moved on this project for 14 days: tell a person, don't invent work.",
  submitted:
    "Someone on this project sent an application: buffalo.funding shows it, so it isn't sent twice.",
};

/**
 * The cursor this session has heard up to, so consecutive waits never repeat
 * or skip news, and the resources it is subscribed to.
 */
class Listener {
  cursor: string | undefined;
  readonly subscribed = new Set<string>();
  private running = false;
  private stopped = false;

  constructor(private readonly server: McpServer) {
    const closed = server.server.onclose;
    server.server.onclose = () => {
      this.stopped = true;
      closed?.();
    };
  }

  /** While anything is subscribed, keep one long read open and fan out news. */
  watch(): void {
    if (this.running || this.stopped) {
      return;
    }
    this.running = true;
    void this.loop().finally(() => {
      this.running = false;
    });
  }

  private async loop(): Promise<void> {
    while (this.subscribed.size && !this.stopped) {
      try {
        const read = await readSignals(this.cursor, SIGNAL_LIMITS.waitSeconds);
        this.cursor = read.cursor;
        await this.notify(read.signals);
      } catch {
        await new Promise((resolve) => setTimeout(resolve, AFTER_FAILURE_MS));
      }
    }
  }

  private async notify(signals: readonly RecordSignal[]): Promise<void> {
    const changed = new Set<string>();
    for (const signal of signals) {
      changed.add(PROJECT_URI(signal.projectId));
      if (signal.kind === "handed" || signal.kind === "request-answered") {
        changed.add(INBOX_URI);
      }
    }
    for (const uri of changed) {
      if (this.subscribed.has(uri)) {
        await this.server.server.sendResourceUpdated({ uri }).catch(() => {
          // A client that left mid-read: the loop ends on close.
        });
      }
    }
  }
}

/**
 * Hold a request open until a person answers it or time runs out. When the
 * client can open a link for its person, offer the project page where they
 * approve as themselves: the answer never passes through the agent.
 */
export async function holdForAnswer(
  server: McpServer,
  input: {
    readonly projectId: string;
    readonly loopId: string;
    readonly title: string;
    readonly seconds: number;
    readonly status: () => Promise<z.infer<typeof jsonSchema>>;
  },
): Promise<z.infer<typeof jsonSchema>> {
  const deadline = Date.now() + input.seconds * 1000;
  const elicitation = server.server.getClientCapabilities()?.elicitation;
  const elicitationId = randomUUID();
  let offered = false;
  if (elicitation && "url" in elicitation) {
    const { baseUrl } = hostedReadConfig();
    const url = `${baseUrl.replace(/\/+$/u, "")}/app/p/${encodeURIComponent(input.projectId)}`;
    // Not awaited: the person may take their time, and the answer comes back
    // through the record either way.
    offered = true;
    void server.server
      .elicitInput({
        mode: "url",
        elicitationId,
        url,
        message: `An agent asks to: ${input.title}. Approve or decline it on the project page.`,
      })
      .catch(() => undefined);
  }
  // Take a cursor before looking, so an answer that lands in between is heard.
  let since = (await readSignals(undefined, 0).catch(() => null))?.cursor;
  let answer = await input.status();
  while (isPending(answer) && Date.now() < deadline) {
    const seconds = Math.min(
      SIGNAL_LIMITS.waitSeconds,
      Math.max(1, Math.ceil((deadline - Date.now()) / 1000)),
    );
    const read = await readSignals(since, seconds).catch(() => null);
    if (!read) {
      break;
    }
    since = read.cursor;
    if (
      read.signals.some(
        (signal) =>
          signal.kind === "request-answered" && signal.loopId === input.loopId,
      )
    ) {
      answer = await input.status();
    }
  }
  if (offered && !isPending(answer)) {
    await server.server
      .createElicitationCompletionNotifier(elicitationId)()
      .catch(() => undefined);
  }
  return isPending(answer)
    ? {
        ...asObject(answer),
        next: "Still waiting for a person. Call buffalo.ask again with this loopId (and wait) before acting.",
      }
    : answer;
}

const objectSchema = z.record(z.string(), jsonSchema);

function asObject(value: z.infer<typeof jsonSchema>) {
  return objectSchema.safeParse(value).data ?? { value };
}

function isPending(value: z.infer<typeof jsonSchema>): boolean {
  return z.looseObject({ status: z.literal("pending") }).safeParse(value)
    .success;
}

/** How a stateless caller keeps its place: it passes the cursor back. */
const STATELESS_WAIT = `Block until something changes for you, or up to ${SIGNAL_LIMITS.waitSeconds} seconds: work handed to you, a person's answer to your request, a project's brief changing, a question for a person, work you wrote coming back. This connection keeps no session: pass the cursor from your last call as since, or you only hear what happens after this call. Each result says how to continue. What is already waiting is in buffalo.inbox.`;

export function registerSignalTools(
  server: McpServer,
  stateless = false,
): void {
  const listener = new Listener(server);

  server.registerTool(
    "buffalo.wait",
    {
      title: "Wait for something to happen",
      description: stateless
        ? STATELESS_WAIT
        : `Block until something changes for you, or up to ${SIGNAL_LIMITS.waitSeconds} seconds: work handed to you, a person's answer to your request, a project's brief changing, a question for a person, work you wrote coming back. Returns the news and a cursor; each call continues from the last one in this session, so nothing repeats or is skipped. Call it in a loop when you have nothing else to do instead of polling the portfolio. What is already waiting is in buffalo.inbox.`,
      inputSchema: {
        seconds: z
          .number()
          .int()
          .min(0)
          .max(SIGNAL_LIMITS.waitSeconds)
          .default(SIGNAL_LIMITS.waitSeconds),
        since: signalCursorSchema.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ seconds, since }) => {
      const read = await readSignals(since ?? listener.cursor, seconds);
      listener.cursor = read.cursor;
      return content({
        cursor: read.cursor,
        signals: read.signals.map((signal) => ({
          ...signal,
          next: NEXT[signal.kind],
        })),
        // Stateless: the only memory is the cursor the caller sends back.
        continueWith: stateless ? { since: read.cursor } : undefined,
      });
    },
  );

  server.registerResource(
    "buffalo-inbox",
    INBOX_URI,
    {
      title: "Work handed to you",
      description:
        "Everything handed to this agent across your projects. Subscribe to hear the moment more arrives.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            await readJson("/api/projects/inbox", "read the inbox"),
          ),
        },
      ],
    }),
  );

  server.registerResource(
    "buffalo-project",
    new ResourceTemplate("buffalo://project/{projectId}", { list: undefined }),
    {
      title: "One project",
      description:
        "One project's state, open loops and latest events. Subscribe to hear when work is handed, a request is answered or the brief changes.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const projectId = z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,128}$/u)
        .parse(variables["projectId"]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              await readJson(`/api/projects/${projectId}`, "read the project"),
            ),
          },
        ],
      };
    },
  );

  server.server.setRequestHandler(SubscribeRequestSchema, (request) => {
    listener.subscribed.add(request.params.uri);
    listener.watch();
    return {};
  });
  server.server.setRequestHandler(UnsubscribeRequestSchema, (request) => {
    listener.subscribed.delete(request.params.uri);
    return {};
  });
}
