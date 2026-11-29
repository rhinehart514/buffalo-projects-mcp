# Buffalo Projects MCP and CLI

The agent tools for [Buffalo Projects](https://buffaloprojects.com), the live, sourced record of startups, builders and opportunities in Buffalo and Western New York.

- `apps/mcp`: the MCP server (`npx buffalo-projects-mcp`). It reads and writes your projects on Buffalo Projects from Claude, Codex or any MCP host.
- `apps/cli`: the `buffalo` command (`npx buffalo-projects`).
- `packages/*`: the shared schema and the project scanner both use.
- `plugins/buffalo-discovery`: a plugin for finding Buffalo jobs and events from an AI assistant.
- `tools/oxlint`: lint rules we use to keep agent-written TypeScript honest.

Jobs and events are also open to any agent without an account: see [jobs MCP](docs/jobs-mcp.md) and [events MCP](docs/events-mcp.md).

## Develop

```bash
corepack enable
pnpm install
pnpm build
pnpm test
```

## How this repo works

This repo is a one-way mirror of the tools in the private Buffalo Projects source. Issues and pull requests are welcome here; accepted changes are applied upstream and arrive in the next sync.
