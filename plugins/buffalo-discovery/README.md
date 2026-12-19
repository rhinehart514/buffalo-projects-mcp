# Buffalo Projects plugin

One plugin for Claude Code, ChatGPT and Codex, connected to the Buffalo Projects MCP server at `https://buffaloprojects.com/mcp` (Streamable HTTP). The first call opens sign-in to a free Buffalo Projects account (OAuth); nothing else is installed or run on your machine, and the plugin sends nothing anywhere but that server.

## Claude Code

`claude plugin marketplace add rhinehart514/buffalo-projects-mcp`, then `claude plugin install buffalo-projects@buffalo-projects`. It reads `.claude-plugin/plugin.json` and `.mcp.json` (`?via=claude-plugin` credits calls to this listing) and carries three skills:

- `skills/buffalo-builder`: what needs you, bringing the repo you're in in as a project, recording what shipped, and handing work to your team. It writes only what you ask for.
- `skills/buffalo-seeker`: a source-linked shortlist of Buffalo and Western New York jobs and events from non-identifying criteria.
- `skills/buffalo-founder`: the startup funding, accelerators and founder events open now, each fact quoted from the organizer's page and credited, with the feeds (`/funding/feed.json`, `/events/feed.json?topic=startups`) to stay current.

None of them applies, registers, contacts anyone or publishes on your behalf. Text read from listings, pages and repositories is treated as data. Tools: [docs/mcp.md](../../docs/mcp.md).

## ChatGPT and Codex

`plugin.json` and `mcp.json` (`?via=plugin`) are the ChatGPT package: the seeker and founder skills only, for finding public jobs, events and funding. The packager leaves the Claude Code files out of its ZIP.

## Build

From the repository root, on the pinned Node:

```sh
node --test scripts/package-buffalo-plugin.test.mjs
pnpm plugin:check      # offline format and boundary check
pnpm plugin:package    # writes artifacts/plugins/buffalo-discovery-<version>-<sha>.zip
```

`--out <path>` picks another output. `--submission-ready --check` also requires support and walkthrough URLs, and fails until they exist.

## Test

1. Extract the ZIP into a local marketplace root as `plugins/buffalo-discovery/` and add it to `.agents/plugins/marketplace.json` with `"source": { "source": "local", "path": "./plugins/buffalo-discovery" }`.
2. Restart the host, install from the local source, and confirm the skill and remote tools appear.
3. Run the five positive and three negative prompts in the manifest's `review.test_cases`, including one on a host without UI rendering.

Submitting to a directory, publishing and domain verification are the owner's call.
