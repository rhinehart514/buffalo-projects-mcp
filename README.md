# Buffalo Projects MCP and CLI

The agent tools for [Buffalo Projects](https://buffaloprojects.com), the live, sourced record of startups, builders and opportunities in Buffalo and Western New York.

## Connect

One remote MCP server: `https://buffaloprojects.com/mcp` (Streamable HTTP). Jobs, events, organizations and funding need no account; your client opens sign-in when you ask about your own projects. Setup for every client: [buffaloprojects.com/developers](https://buffaloprojects.com/developers).

- Claude Code: `claude plugin marketplace add rhinehart514/buffalo-projects-mcp`, then `claude plugin install buffalo-projects@buffalo-projects`
- Gemini CLI: `gemini extensions install https://github.com/rhinehart514/buffalo-projects-mcp`
- Any other client: add `https://buffaloprojects.com/mcp` as a remote server.

The JSON API and open data files need no key: see [the developer docs](https://buffaloprojects.com/developers).

## What's here

- `apps/mcp`: the project record tools the server runs.
- `apps/cli`: the `buffalo` command.
- `packages/*`: the shared schema and HTTP client both use.
- `plugins/buffalo-discovery`: the plugin. In Claude Code it reads and keeps your own projects, teams and handoffs, and finds Buffalo jobs, events and open startup funding; in ChatGPT and Codex it finds jobs, events and funding.
- `tools/oxlint`: lint rules we use to keep agent-written TypeScript honest.

## Develop

```bash
corepack enable
pnpm install
pnpm build
pnpm test
```

## How this repo works

This repo is a one-way mirror of the tools in the private Buffalo Projects source. Issues and pull requests are welcome here; accepted changes are applied upstream and arrive in the next sync.
