import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseOptions, positional } from "./cliOptions.js";
import { authCommand, configCommand, loginCommand } from "./authCommands.js";
import {
  addEvidence,
  addMilestone,
  initProject,
  lintProject,
  logWork,
  newFromExample,
} from "./localCommands.js";
import {
  contextCommand,
  hooksCommand,
  logSessionCommand,
  recallCommand,
} from "./recordCommands.js";
import {
  agentCommand,
  briefCommand,
  connect,
  focusCommand,
  goalCommand,
  modelCommand,
  moveCommand,
  partCommand,
  projectIdFor,
  taskCommand,
} from "./projectModelCommands.js";
import { recordBriefCommand } from "./recordBrief.js";
import {
  briefSinceCommand,
  writeContextCommand,
} from "./contextFileCommands.js";
import { workCommand } from "./workCommand.js";
import { checkCommand } from "./checkCommand.js";
import { skillsCommand } from "./skillsCommand.js";
import { exportCommand, recordCommand, scanCommand } from "./scanCommands.js";
import {
  captureProject,
  ciProject,
  diffProject,
  examplesCommand,
  previewProject,
  pullProject,
  pushProject,
  statusProject,
} from "./syncCommands.js";
import {
  CliActionError,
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
// captures the session's commits at session end (write). `buffalo hooks install`
// wires both into Claude Code so the loop turns with zero manual steps.

export async function run(argv = process.argv.slice(2)): Promise<number> {
  const options = parseOptions(argv);
  const args = positional(argv);
  const [command, subcommand, ...rest] = args;

  if (!command || command === "help" || command === "-h") {
    console.log(usage());
    return 0;
  }

  try {
    if (command === "init") {
      return await initProject(options);
    }

    if (command === "new") {
      return await newFromExample(options);
    }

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

    if (command === "lint") {
      return await lintProject(subcommand, options);
    }

    if (command === "status") {
      return await statusProject(options);
    }

    if (command === "capture") {
      return await captureProject(options);
    }

    if (command === "examples") {
      return await examplesCommand(subcommand, options);
    }

    if (command === "diff") {
      return await diffProject(options);
    }

    if (command === "preview") {
      return await previewProject(options);
    }

    if (command === "push") {
      return await pushProject(options);
    }

    if (command === "pull") {
      return await pullProject(options);
    }

    if (command === "ci") {
      return await ciProject(options);
    }

    if (command === "add" && subcommand === "evidence") {
      return await addEvidence(rest[0], options);
    }

    if (command === "add" && subcommand === "milestone") {
      return await addMilestone(rest.join(" "), options);
    }

    if (command === "log") {
      return await logWork([subcommand, ...rest].join(" "), options);
    }

    if (command === "record") {
      return await recordCommand(options);
    }

    if (command === "context") {
      if (argv.includes("--write")) {
        return await writeContextCommand(argv, options);
      }
      return await contextCommand(options);
    }

    if (command === "brief") {
      const session = await connect(options);
      if (session?.token.startsWith("bpk_")) {
        return await recordBriefCommand(
          argv,
          options,
          session,
          await projectIdFor(options),
        );
      }
      if (argv.includes("--since")) {
        return await briefSinceCommand(argv, options);
      }
      return await briefCommand(argv, options);
    }

    if (command === "focus") {
      return await focusCommand([subcommand, ...rest].join(" "), options);
    }

    if (command === "goal") {
      return await goalCommand(subcommand, rest, argv, options);
    }

    if (command === "part") {
      return await partCommand(subcommand, rest, argv, options);
    }

    if (command === "model") {
      return await modelCommand(subcommand, rest, options);
    }

    if (command === "move") {
      return await moveCommand(subcommand, rest, argv, options);
    }

    if (command === "agent") {
      return await agentCommand(subcommand, rest, argv, options);
    }

    if (command === "task") {
      return await taskCommand(subcommand, rest, argv, options);
    }

    if (command === "recall") {
      return await recallCommand([subcommand, ...rest].join(" "), options);
    }

    if (command === "log-session") {
      return await logSessionCommand(options);
    }

    if (command === "hooks") {
      return await hooksCommand(subcommand, options);
    }

    if (command === "export") {
      return await exportCommand(subcommand, options);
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
