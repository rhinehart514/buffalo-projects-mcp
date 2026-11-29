import { projectTemplateTypes } from "@buffalo/projectmd";
import type { ProjectTemplateType } from "@buffalo/schema";

export interface CliOptions {
  json: boolean;
  force: boolean;
  template?: ProjectTemplateType;
  caption?: string;
  milestone?: string;
  note?: string;
  days?: number;
  remote?: string;
  from?: string;
  accept?: string;
  project?: string;
  push: boolean;
  dryRun: boolean;
  yes: boolean;
  save: boolean;
  markdown: boolean;
  daysSet: boolean;
  limit?: number;
  global: boolean;
  git: boolean;
  quiet: boolean;
  url?: string;
  all?: boolean;
  gitignore?: boolean;
}

export interface BuffaloConfig {
  defaultVisibility?: "private" | "link" | "public";
  /** Visibility of work entries `buffalo log-session` writes from commits. */
  commitVisibility?: "private" | "public";
  defaultTemplate?: ProjectTemplateType;
  editor?: string;
  /** Legacy fallback for early local builds. */
  token?: string;
  syncBaseUrl?: string;
}

export function optionValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);

  return index === -1 ? undefined : argv[index + 1];
}

function numericOption(
  argv: string[],
  name: string,
  fallback?: number,
): number | undefined {
  const raw = optionValue(argv, name);
  if (raw === undefined) {
    return fallback;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function isProjectTemplateType(value: string): value is ProjectTemplateType {
  return projectTemplateTypes.some((candidate) => candidate === value);
}

function isDefaultVisibility(
  value: string,
): value is NonNullable<BuffaloConfig["defaultVisibility"]> {
  return value === "private" || value === "link" || value === "public";
}

export function parseOptions(argv: string[]): CliOptions {
  const template = optionValue(argv, "--template");

  return {
    json: argv.includes("--json"),
    force: argv.includes("--force"),
    template:
      template && isProjectTemplateType(template) ? template : undefined,
    caption: optionValue(argv, "--caption"),
    milestone: optionValue(argv, "--milestone"),
    note: optionValue(argv, "--note"),
    days: numericOption(argv, "--days", 7),
    remote: optionValue(argv, "--remote"),
    from: optionValue(argv, "--from"),
    accept: optionValue(argv, "--accept"),
    project: optionValue(argv, "--project"),
    push: argv.includes("--push"),
    dryRun: argv.includes("--dry-run"),
    yes: argv.includes("--yes"),
    save: argv.includes("--save"),
    markdown: argv.includes("--markdown"),
    daysSet: argv.includes("--days"),
    limit: argv.includes("--limit")
      ? numericOption(argv, "--limit")
      : undefined,
    global: argv.includes("--global"),
    git: argv.includes("--git"),
    quiet: argv.includes("--quiet"),
    url: optionValue(argv, "--url"),
    all: argv.includes("--all"),
    gitignore: argv.includes("--gitignore"),
  };
}

export function positional(argv: string[]): string[] {
  const values: string[] = [];
  const valueless = new Set([
    "--json",
    "--force",
    "--dry-run",
    "--yes",
    "--push",
    "--save",
    "--markdown",
    "--global",
    "--git",
    "--quiet",
    "--all",
    "--watch",
    "--help",
    "--write",
    "--gitignore",
    "--model-only",
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value) {
      continue;
    }
    if (value.startsWith("--")) {
      index += valueless.has(value) ? 0 : 1;
      continue;
    }
    values.push(value);
  }

  return values;
}

export function parseConfigToml(value: string): BuffaloConfig {
  const config: BuffaloConfig = {};

  for (const line of value.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+)\s*=\s*"(.*)"\s*$/.exec(line.trim());
    if (!match) {
      continue;
    }

    const key = match[1];
    const rawValue = match[2]?.replace(/\\"/g, '"') ?? "";

    if (key === "defaultVisibility") {
      if (isDefaultVisibility(rawValue)) {
        config.defaultVisibility = rawValue;
      }
    } else if (
      key === "commitVisibility" &&
      (rawValue === "private" || rawValue === "public")
    ) {
      config.commitVisibility = rawValue;
    } else if (key === "defaultTemplate" && isProjectTemplateType(rawValue)) {
      config.defaultTemplate = rawValue;
    } else if (key === "editor") {
      config.editor = rawValue;
    } else if (key === "token") {
      config.token = rawValue;
    } else if (key === "syncBaseUrl") {
      config.syncBaseUrl = rawValue;
    }
  }

  return config;
}

export function serializeConfigToml(
  config: BuffaloConfig,
  options: { includeToken?: boolean } = {},
): string {
  return Object.entries(config)
    .filter(([key]) => key !== "token" || options.includeToken === true)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key} = "${String(value).replace(/"/g, '\\"')}"`)
    .join("\n")
    .concat("\n");
}
