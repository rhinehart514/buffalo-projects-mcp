import { defineConfig } from "tsup";

export default defineConfig({
  // http.ts is a second entry (the Streamable-HTTP transport) so it emits
  // dist/http.js for index.ts's lazy `import("./http.js")`. Keeping it a
  // separate chunk means the default stdio path never loads the HTTP stack.
  entry: { index: "src/index.ts", http: "src/http.ts" },
  format: ["esm"],
  platform: "node",
  target: "node18",
  // Inline the internal @buffalo/* workspace libs; keep the MCP SDK and zod
  // external so they install as normal dependencies.
  noExternal: [/^@buffalo\//],
  // Shebang first, then a real `require` via createRequire so any bundled
  // CJS dep can require() node builtins from an ESM bundle. The source no
  // longer carries its own shebang.
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire } from "node:module";',
      "const require = createRequire(import.meta.url);",
    ].join("\n"),
  },
  clean: true,
  dts: false,
  sourcemap: false,
  // Each entry must be self-contained. With splitting on, esbuild hoists the
  // top-level run-as-bin side effect into a shared chunk, breaking the
  // `import.meta.url === argv[1]` check (it then points at the chunk, not the
  // launched entry) so the server never boots. Self-contained entries keep
  // dist/index.js the real bin entrypoint.
  splitting: false,
});
