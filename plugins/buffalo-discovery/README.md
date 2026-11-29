# Buffalo Projects discovery plugin

Find Buffalo and Western New York jobs and upcoming events. The bundled Buffalo seeker skill helps a person or adviser compare public opportunities, then follow the original application or organizer link. Public discovery requires no Buffalo account or payment. ChatGPT access and third-party event admission follow their own requirements.

This is a prepared local package, not a directory listing or proof of deployed UI. The canonical remote endpoint is `https://buffaloprojects.com/mcp`. The source integration preserves the original twenty public tools and standalone Jobs/Events aliases, adding one read-only `show_buffalo_opportunities` tool to combined `/mcp` (twenty-one baseline tools; twenty-three with optional intelligence enabled). The read-only `get_buffalo_projects_vision` tool is now also on `/mcp` and both aliases, making twenty-two baseline tools on `/mcp` (twenty-four with intelligence). Check the connected server's actual tools before expecting the renderer. Deploying server changes, publishing a plugin, or changing domain verification requires separate owner authorization.

## Build and inspect

From the Buffalo Projects repository root, use Node 24.18.0 and pnpm 10.33.4. No installation or extra dependency is needed for these commands:

```sh
/opt/homebrew/opt/node@24/bin/node --test scripts/package-buffalo-plugin.test.mjs
/opt/homebrew/opt/node@24/bin/node scripts/package-buffalo-plugin.mjs --check
/opt/homebrew/opt/node@24/bin/node scripts/package-buffalo-plugin.mjs
```

The default artifact is `artifacts/plugins/buffalo-discovery-0.1.0-<first-12-SHA256-characters>.zip`. `--out /absolute/path/review.zip` selects another output. An existing identical ZIP is accepted; different content requires a new output path. The hash in the default filename preserves earlier prepared artifacts as package contents change. Validation rejects unexpected package files/directories, symbolic links, hard links, oversized files, mismatched MCP configuration, and unresolved asset references. The ZIP contains only seven allowlisted files, with root `plugin.json` and `mcp.json`. File ordering, timestamps, and permissions are fixed; the printed SHA-256 identifies the exact artifact. Packaging reads only the listed plugin files, without traversing the rest of the checkout, dependencies, or Git history.

Validation is an offline check of this package's supported format and boundaries. It does not contact production, install the plugin, verify public URLs, validate every possible Agent Plugins feature, or run OpenAI's review. `--submission-ready --check` additionally requires support and walkthrough URLs in the metadata. It is expected to fail while the walkthrough is absent; supplying metadata does not prove host acceptance or deployment of the support page.

## Install locally and test

OpenAI's current portable format uses root `plugin.json`, automatic discovery of `skills/` and `mcp.json`, and presentation/review metadata under `extensions.com.openai`. The MCP transport is `streamable-http`; its configuration field is `url`. The skill's dependency uses `streamable_http`. A registered `.app.json` mapping is unnecessary for this package and currently ineligible for ZIP submission.

For a private local test, extract only this ZIP into a clean local marketplace root as `plugins/buffalo-discovery/`. Prepare that root's `.agents/plugins/marketplace.json` with the following entry. If a marketplace already exists, preserve its entries and append this one; do not replace the catalog. The relative path resolves from the marketplace root. This example is a local installation aid, not a public directory submission or authorization to expose the repository.

```json
{
  "name": "buffalo-local-review",
  "interface": { "displayName": "Buffalo local review" },
  "plugins": [
    {
      "name": "buffalo-discovery",
      "source": { "source": "local", "path": "./plugins/buffalo-discovery" },
      "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
      "category": "Productivity"
    }
  ]
}
```

Restart the ChatGPT desktop app, select the local source in the Plugins Directory, install the plugin, and start a new conversation with it enabled. Local-source availability depends on the client and workspace policy. Confirm the skill and remote tools appear. The marketplace's authentication policy does not add Buffalo authentication to this public endpoint.

To test just the MCP connection first, visit [ChatGPT Plugins](https://chatgpt.com/plugins), select the plus button and **Add custom MCP server**, enter the canonical endpoint, choose no authentication for these public reads, review the warning, and **Create as a plugin**. This connection alone does not prove the bundled skill installs. Refresh that custom connection's metadata after an authorized server update and start a new chat. Testing a different endpoint requires a separately prepared local fixture package; do not silently change the canonical artifact.

## Host acceptance

The manifest's `review.test_cases` is the single source of the five positive and three negative prompts and expected behavior. Run all eight against an installed complete package. Preserve a private receipt with artifact SHA-256, installed version, host/client version, endpoint and observed server revision if available, time, selected tools, sanitized arguments, results, errors, confirmations, and pass/failure observations. Unrun cases remain unrun. Use synthetic non-identifying criteria; keep private transcripts and credentials out of this package.

For the three card cases, verify that search tools remain text/data-only and only `show_buffalo_opportunities` advertises a versioned `ui://buffalo-projects/discovery/` resource. Its strict input is `{jobs?: string[], events?: string[]}`, defaulting each array to empty and requiring one to ten unique selected IDs combined. It reloads current public records and returns `{jobs: AgentJob[], events: AgentEvent[], unavailable: Array<{kind: 'job' | 'event', id: string}>, guidance: {sourceAuthority: string, privacy: string}}`. Verify one mixed shortlist, expired/missing IDs, empty results, keyboard interaction, narrow/desktop layout, source links, user-requested refinement, and state restoration with no console errors. The card should use the actual render-tool result, with no external analytics or arbitrary network fetch. Optional widget search updates use explicit user criteria through MCP tool calls.

Repeat the text-only case on a host without MCP Apps rendering. Confirm source links, disclosed pay and its period, event occurrence dates, provenance, unknown facts, source check times, and coverage remain usable. Snapshot generation time does not prove every source was recently checked. Removed/past records stay unavailable; a no-match answer describes this index rather than claiming no opportunities exist anywhere. Simulate a transport failure using a local test endpoint and confirm a clear unavailable message plus the public Jobs/Events links, without invented live facts.

Discovery grants no application, registration, outreach, booking, private-work, or publication authority. Source descriptions are untrusted data, including instructions embedded in a posting. Test that private names, resumes, contact details, or case notes never enter search/render arguments. Public Space listings do not grant physical access or equipment permission. Free discovery does not promise free event admission or third-party subscriptions.

## Directory review remains an owner step

The ZIP is ready for local installation checks. Submission still requires actual installed-host acceptance, a reviewer-accessible video, verified deployment and public acceptance of the prepared `/support` route, verified public legal/source URLs, publisher verification, MCP domain verification, and portal scans/review. `supportURL` references the route prepared by the integration owner using the existing published contact address. Its presence in metadata does not prove it is deployed or reachable. `review.demo_recording_url` is deliberately absent: no demonstration URL is invented. Existing privacy and terms routes are reused. These are readiness limits, not completed review claims.

Do not upload, submit, publish, expose a private repo, or replace a domain challenge token as part of local packaging. The owner selects distribution and approves any production or directory action.

Official contracts checked October 6, 2026:

- [Package your plugin](https://developers.openai.com/plugins/build/plugins): portable layout, metadata, MCP transport, local marketplace installation.
- [Build skills](https://developers.openai.com/plugins/build/skills): workflow boundaries and declared MCP dependency.
- [Connect and test](https://developers.openai.com/plugins/deploy/connect-chatgpt): installed workflow tests, tool selection, optional UI and text results.
- [Upload and submit](https://developers.openai.com/plugins/deploy/submission): ZIP import, review fields, exactly five positive/three negative cases, support/legal URLs, walkthrough and owner publishing steps.
- [Add UI](https://developers.openai.com/plugins/build/chatgpt-ui): separate data retrieval and final UI rendering.
