import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  writeFile,
  rename,
  unlink,
} from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout } from "node:timers/promises";
import { cwdPath } from "./cliWorkspace.js";

export interface CliSession {
  sessionId?: string;
  lastSha?: string;
  branch?: string;
}

export async function readCliSession(): Promise<CliSession> {
  try {
    return (
      JSON.parse(await readFile(cwdPath(".buffalo", "session.json"), "utf8")) ??
      {}
    );
  } catch {
    return {};
  }
}

export async function updateCliSession(
  update: (current: CliSession) => CliSession,
): Promise<CliSession> {
  const file = cwdPath(".buffalo", "session.json");
  const lock = `${file}.lock`;
  await mkdir(dirname(file), { recursive: true });
  const deadline = Date.now() + 1_000;
  let handle;
  while (!handle) {
    try {
      handle = await open(lock, "wx", 0o600);
    } catch (error) {
      if (
        !(
          error instanceof Error &&
          "code" in error &&
          error.code === "EEXIST"
        ) ||
        Date.now() >= deadline
      )
        throw error;
      await setTimeout(10);
    }
  }
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const next = update(await readCliSession());
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporary, file);
    return next;
  } finally {
    await unlink(temporary).catch(() => {});
    await handle.close();
    await unlink(lock);
  }
}
