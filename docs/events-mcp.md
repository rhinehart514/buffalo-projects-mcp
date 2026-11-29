# Buffalo Events MCP

Buffalo Events MCP gives agents free, read-only access to upcoming, independently organized events in Buffalo and Western New York. It uses the same published snapshot as the [Events page](https://buffaloprojects.com/events) and the calendar feed.

## Connect

Use this Streamable HTTP endpoint:

```text
https://buffaloprojects.com/api/events/mcp
```

No account or API key is required. Partners can add a Buffalo Projects organization key as a bearer token for organization-level usage attribution and a managed fair-use limit, exactly as with [Jobs MCP](jobs-mcp.md):

```http
Authorization: Bearer bd_live_your_key
```

For clients that use a JSON configuration:

```json
{
  "mcpServers": {
    "buffalo-events": {
      "type": "http",
      "url": "https://buffaloprojects.com/api/events/mcp"
    }
  }
}
```

## Tools

### `search_events`

Search published events by words (`query`), an inclusive date window (`from`, `to`, as `YYYY-MM-DD`), organizer (`host`), and event type (`type`). Without `from`, results start today, so the default is upcoming events, soonest first. Page with `offset` and `limit` (up to 50); the response's `pagination.nextOffset` is `null` on the last page.

### `get_event`

Load one published event by the ID returned from `search_events`. That is the same ID as in `https://buffaloprojects.com/events/{id}`. An unknown or expired ID returns `event: null`, not an error.

### `get_event_history`

Load one host's record by the `host` name `search_events` returns (case does not matter): past and upcoming date counts, the first date on record, the last past date, the next date, and each program with at least two dates, including programs with no date listed now. Past dates come from the records and the first-seen ledger, which keeps every event that left after its date. `everyMonth` is set only when every calendar month in the span had a listed date. Nothing here is a stated or predicted cadence: counts start when Buffalo Projects began reading the host's sources. An unknown host returns `history: null`.

### `list_event_sources`

List the snapshot's source runs (health, observed and published counts, reasons) and the calendar feeds and pages Buffalo Projects reads.

## Output contract

Every tool declares a zod-generated `outputSchema`. Each event is a published event as defined at [`/schemas/event.json`](https://buffaloprojects.com/schemas/event.json), plus two fields:

- `detailUrl`: the Buffalo Projects page for the event.
- `nextDate`: the first occurrence inside the searched window.

The JSON Schema is generated from the zod schema the app validates against, so events from this server pass it. Objects are open, which means fields may be added later without breaking validators.

## Authority and privacy

Events are organized by the credited organizer, not by Buffalo Projects. Present the organizer, the source's own date wording (`dateOrCadence`), `checkedAt`, and `sourceUrl`, and send people to the organizer to confirm details or register. The tools never register anyone or confirm attendance.

Send event criteria only. Do not send names, contact details, or other personal information.

## Availability

The endpoint supports MCP Streamable HTTP over `POST` and metadata discovery over `GET`. Responses are not cached. General traffic is rate-limited, and optional organization keys have a rolling fair-use quota.
