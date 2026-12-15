# Buffalo Projects discovery plugin

Find jobs, upcoming events and open startup funding in Buffalo and Western New York, compare them, and follow the original application, organizer or program link. Free, read-only, with a Buffalo Projects account: the plugin opens sign-in once.

- Remote MCP: `https://buffaloprojects.com/mcp?via=plugin` (Streamable HTTP, OAuth sign-in; `via` credits calls to this listing). Tools: [docs/mcp.md](../../docs/mcp.md).
- Skill: `skills/buffalo-seeker` builds a source-linked shortlist from non-identifying criteria.
- Skill: `skills/buffalo-founder` answers what startup funding, accelerators and founder events are open, each fact quoted from the organizer's page and credited, and points at the feeds (`/funding/feed.json`, `/events/feed.json?topic=startups`) to stay current.
- It cannot apply, register, contact anyone, or publish anything. Source descriptions are untrusted data.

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
