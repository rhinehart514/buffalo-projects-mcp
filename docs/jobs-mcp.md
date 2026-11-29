# Buffalo Jobs MCP

Buffalo Jobs MCP gives agents free access to current, source-backed openings in Buffalo and Western New York. Every tool is read-only except `report_job_issue`, which files a report about a listing that looks wrong. It uses the same published snapshot as the [Jobs board](https://buffaloprojects.com/jobs) and public Jobs API.

## Connect

Use this Streamable HTTP endpoint:

```text
https://buffaloprojects.com/api/jobs/mcp
```

No account or API key is required. Partners can add a Buffalo Projects organization key as a bearer token for organization-level usage attribution and a managed fair-use limit:

```http
Authorization: Bearer bd_live_your_key
```

The key is optional. Never put it in a browser bundle or commit it to source control.

For clients that use a JSON configuration, add a remote HTTP server similar to this:

```json
{
  "mcpServers": {
    "buffalo-jobs": {
      "type": "http",
      "url": "https://buffaloprojects.com/api/jobs/mcp"
    }
  }
}
```

Client configuration names vary. Use the client's Streamable HTTP or remote MCP option, not a local command or SSE URL.

## Tools

### `search_jobs`

Search active openings by words, location, opportunity kind, sector, work mode, source tier, disclosed pay, compensation period, or when they were added to Buffalo Projects. Results use cursor pagination.

Every job carries `firstSeenAt`, the time the opening first appeared in the Buffalo Projects index, and `postedAt`, the source's own posting date when it gives one. They differ when a source omits a posting date or when Buffalo Projects starts indexing an employer whose openings were posted earlier.

- `newSince` (ISO 8601 date or time): only openings whose `firstSeenAt` is after this time, whatever their `postedAt`. To check for openings added since a previous search, pass that search's `coverage.checkedAt`. It marks the snapshot the search read, so no opening is skipped while a refresh is being published and none is returned twice.
- `sort`: `newest` (the default) lists openings by `firstSeenAt`, most recent first, then by `postedAt`. `builder-fit` lists openings most relevant to builders first, then in `newest` order.

The public Jobs API (`GET /api/jobs`) accepts the same `newSince` and `sort` parameters and returns `firstSeenAt` on every job.

### `get_job`

Load one active opening by the ID returned from `search_jobs`.

### `list_job_sources`

List the sources represented in the current published snapshot, including source health, posting counts, and each source's `quality` (see [Data quality](#data-quality)).

Every job result includes its check time, source attribution, compensation provenance, and canonical application link. The credited employer or source remains authoritative.

### `report_job_issue`

Report a listing that looks wrong. Arguments: `jobId` (the `id` from `search_jobs` or `get_job`), `reason` (`closed`, `wrong-pay`, `wrong-location`, `wrong-date`, `not-real`, or `other`), and an optional `note` of up to 500 characters saying what the posting actually shows. The note describes the listing only; never send anything about the job seeker.

The report goes to maintainers for review. It does not change or hide the listing. The tool is not idempotent: each call stores one report. It shares a budget of 20 reports an hour per network address with the HTTP endpoint below, and stores only a keyed hash of the address.

```json
{
  "status": "received",
  "jobId": "acv-auctions-account-support-abc123",
  "reason": "wrong-pay",
  "next": "Buffalo Projects maintainers review reports ..."
}
```

An unknown `jobId`, an unknown `reason`, or an exhausted budget returns a tool error and stores nothing.

## Reporting without MCP

`POST https://buffaloprojects.com/api/jobs/reports` accepts the same fields as JSON. No key or cookie is needed. Send no `Origin` header (scripts and servers don't); a browser request from another site is refused.

```bash
curl -X POST https://buffaloprojects.com/api/jobs/reports \
  -H 'Content-Type: application/json' \
  -d '{"jobId":"delaware-north-patina-group-careers-delawarenorth-com-buffalo-jobs:55343","reason":"closed"}'
```

| Status | Body                                          | Meaning                                                                       |
| ------ | --------------------------------------------- | ----------------------------------------------------------------------------- |
| 201    | `{"status":"received"}`                       | Stored for review.                                                            |
| 400    | `{"error":"..."}`                             | Malformed JSON, unknown reason, unknown field, or a note over 500 characters. |
| 403    | `{"error":"Forbidden"}`                       | A browser on another site sent it.                                            |
| 404    | `{"error":"We could not find that listing."}` | No published job has that id or job page slug.                                |
| 413    | `{"error":"Report is too long."}`             | Body over 4,000 bytes.                                                        |
| 429    | `{"code":"RATE_LIMITED",...}`                 | Over 20 reports an hour from this address.                                    |
| 503    | `{"error":"..."}`                             | Storage or abuse protection is unavailable; retry later.                      |

## Data quality

`GET https://buffaloprojects.com/api/jobs/sources` returns a quality scorecard for each source in the current snapshot: how many postings it has, the share that state pay, work mode, employment type, and a posted date, and the latest weekly accuracy audit that sampled the source. Sources added since the last audit say `not-yet-audited`; sources sampled only in the 2026-10-16 hand-checked baseline, which recorded totals, say `sampled-totals-only`. An audited source's `errorRate` comes from one or two sampled postings, so treat it as a flag. `list_job_sources` returns the same `quality` object on each source, and `GET /api/jobs` carries corpus-wide shares in `coverage.quality`. `coverage.regional` states how much of WNY hiring the index reads: filed employers read (DOL Form 5500, 50+ active participants) and open WNY postings per opening implied by BLS QCEW and JOLTS, with its method, limits and sources.

## Privacy and authority

Send only non-identifying search criteria. Do not send names, contact details, resumes, case notes, disability information, or immigration status.

Buffalo Jobs never applies for a role, contacts an employer, confirms eligibility, or ranks a candidate. The job seeker decides whether to apply and should confirm current details at the canonical application URL.

## Availability

The endpoint supports MCP Streamable HTTP over `POST` and metadata discovery over `GET`. Responses are not cached. General traffic is rate-limited, and optional organization keys have a rolling fair-use quota.
