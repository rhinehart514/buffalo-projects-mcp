import { fileURLToPath } from "node:url";
import tsconfig from "./tsconfig.base.json";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  resolve: {
    alias: Object.entries(tsconfig.compilerOptions.paths).map(
      ([name, [source]]) => ({
        find: name.includes("*")
          ? new RegExp(`^${name.replace("*", "(.+)")}$`)
          : name,
        replacement: `${root}${source.replace("*", "$1")}${name.includes("*") ? ".ts" : ""}`,
      }),
    ),
  },
  test: {
    include: [
      "apps/cli/src/**/*.{test,spec}.ts",
      "apps/mcp/src/**/*.{test,spec}.ts",
      "packages/*/src/**/*.{test,spec}.ts",
    ],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.scratch/**",
      "**/.cleanup-audit/**",
      "**/.artifacts/**",
      "**/artifacts/**",
      "**/output/**",
    ],
    coverage: {
      include: ["packages/*/src/**/*.ts"],
      exclude: ["packages/*/src/**/*.test.ts"],
      reporter: ["text", "json-summary"],
      // Shared packages are small, behavior-heavy modules. Keep their aggregate
      // gate high enough that one well-tested package cannot mask several weak
      // ones; the focused package tests provide the per-module proof.
      thresholds: {
        statements: 90,
        branches: 80,
        functions: 90,
        lines: 90,
      },
    },
  },
});
