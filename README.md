# Buffalo Projects MCP and CLI

The agent tools for [Buffalo Projects](https://buffaloprojects.com), the live, sourced record of startups, builders and opportunities in Buffalo and Western New York.

- `apps/mcp`: the builder MCP's project record tools. Buffalo Projects serves them at `https://buffaloprojects.com/api/agent/mcp`; add that address to Claude, ChatGPT, Cursor or any MCP host and sign in.
- `apps/cli`: the `buffalo` command.
- `packages/*`: the shared schema and HTTP client both use.
- `plugins/buffalo-discovery`: a plugin for finding Buffalo jobs, events and open startup funding from an AI assistant.
- `tools/oxlint`: lint rules we use to keep agent-written TypeScript honest.

Jobs and events are also open to any agent without an account: see [the developer docs](https://buffaloprojects.com/developers).

## Develop

```bash
corepack enable
pnpm install
pnpm build
pnpm test
```

## How this repo works

This repo is a one-way mirror of the tools in the private Buffalo Projects source. Issues and pull requests are welcome here; accepted changes are applied upstream and arrive in the next sync.
