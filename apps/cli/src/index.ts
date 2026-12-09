import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOptions, positional, type CliOptions } from "./cliOptions.js";
import { authCommand, configCommand, loginCommand } from "./authCommands.js";
import {
  contextCommand,
  hooksCommand,
  logSessionCommand,
  logWork,
  recallCommand,
  setupCommand,
} from "./recordCommands.js";
import { recordBriefCommand } from "./recordBrief.js";
import {
  connect,
  folderProject,
  loginBaseUrl,
  readConfig,
  readState,
  rememberProject,
  whichProjectError,
} from "./cliWorkspace.js";
import { workCommand } from "./workCommand.js";
import { checkCommand } from "./checkCommand.js";
import { skillsCommand } from "./skillsCommand.js";
import { scanCommand } from "./scanCommands.js";
import {
  CliActionError,
  notConnectedError,
  printJson,
  printUsageError,
  usage,
} from "./cliOutput.js";

interface CliErrorOutput {
  ok: false;
  error: string;
  next?: string;
  status?: number;
  baseUrl?: string;
}

// The same record that fills from your work is your agent's memory of you.
// `buffalo context` injects it at session start (read); `buffalo log-session`
// records the session's commits at session end (write). `buffalo hooks install`
// wires both into Claude Code so the loop turns with zero manual steps.

/** `buffalo brief` and `buffalo context --write`: the record's brief, as a file. */
async function briefFile(argv: string[], options: CliOptions): Promise<number> {
  const session = await connect(options);
  if (!session) {
    if (options.quiet) return 0;
    throw notConnectedError(loginBaseUrl(options, await readConfig()));
  }
  try {
    const found = await folderProject(session, options);
    if (!found) {
      throw await whichProjectError(session);
    }
    await rememberProject(found.projectId);
    return await recordBriefCommand(argv, options, session, found.projectId);
  } catch (error) {
    // A hook may never block a session.
    if (options.quiet) return 0;
    throw error;
  }
}

/** Where this machine and folder are in login → check → setup, as one line. */
async function nextStep(options: CliOptions): Promise<string> {
  try {
    if (!(await connect(options))) {
      return "Next: buffalo login";
    }
    return (await readState())?.projectId
      ? "Next: buffalo brief refreshes .buffalo/context.md; buffalo work does what was handed to you."
      : "Next: buffalo check, then buffalo setup in your project's folder.";
  } catch {
    return "Next: buffalo login";
  }
}

export async function run(argv = process.argv.slice(2)): Promise<number> {
  const options = parseOptions(argv);
  const args = positional(argv);
  const [command, subcommand, ...rest] = args;

  if (
    !command ||
    command === "help" ||
    command === "-h" ||
    command === "--help"
  ) {
    console.log(usage());
    console.log(`\n${await nextStep(options)}`);
    return 0;
  }

  try {
    if (command === "login") {
      return await loginCommand(options);
    }

    if (command === "auth" || command === "whoami") {
      return await authCommand(options);
    }

    if (command === "config") {
      return await configCommand(
        [subcommand, ...rest].filter((value): value is string =>
          Boolean(value),
        ),
        options,
      );
    }

    if (command === "log") {
      return await logWork([subcommand, ...rest].join(" "), options);
    }

    if (command === "context") {
      if (argv.includes("--write")) {
        return await briefFile(argv, options);
      }
      return await contextCommand(options);
    }

    if (command === "brief") {
      return await briefFile(argv, options);
    }

    if (command === "recall") {
      return await recallCommand([subcommand, ...rest].join(" "), options);
    }

    if (command === "log-session") {
      return await logSessionCommand(options);
    }

    if (command === "setup") {
      return await setupCommand(options);
    }

    if (command === "hooks") {
      return await hooksCommand(subcommand, options);
    }

    if (command === "work") {
      return await workCommand(argv, options);
    }

    if (command === "check") {
      return await checkCommand(subcommand, options);
    }

    if (command === "skills") {
      return await skillsCommand(subcommand, argv, options);
    }

    if (command === "scan") {
      return await scanCommand(options);
    }

    printUsageError(options);
    return 1;
  } catch (error) {
    // A typed CLI error already carries a human next action — emit it as clean
    // structured JSON (never a raw, double-encoded API body) or a two-line
    // message in text mode.
    if (error instanceof CliActionError) {
      if (options.json) {
        const output: CliErrorOutput = {
          ok: false,
          error: error.message,
        };
        if (error.next) output.next = error.next;
        if (error.status) output.status = error.status;
        if (error.baseUrl) output.baseUrl = error.baseUrl;
        printJson(output);
      } else {
        console.error(error.message);
        if (error.next) {
          console.error(error.next);
        }
      }
      return 1;
    }

    const message = error instanceof Error ? error.message : "Unknown error";

    if (options.json) {
      printJson({ ok: false, error: message });
    } else {
      console.error(message);
    }

    return 1;
  }
}

// Run when invoked as a bin. A raw `import.meta.url === file://argv[1]` check
// breaks under a global/npx symlink (argv[1] is the symlink, import.meta.url is
// the resolved target), so compare real paths.
function invokedAsBin(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (invokedAsBin()) {
  process.exitCode = await run();
}
