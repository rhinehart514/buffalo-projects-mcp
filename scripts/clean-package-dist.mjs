import { rm } from "node:fs/promises";
import { resolve } from "node:path";

await rm(resolve(process.argv[2] ?? "dist"), { recursive: true, force: true });
