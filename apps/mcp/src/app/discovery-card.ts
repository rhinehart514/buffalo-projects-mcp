import { JobPaySchema, FACT_ORIGINS } from "@buffalo/schema/jobPay";
/** Standard MCP Apps bridge. All authoritative records arrive through tool results. */
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { McpUiToolInputNotification } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

type Kind = "jobs" | "events";
const optionalText = z.string().nullish();
const DiscoveryPayFactSchema = z
  .strictObject({
    value: JobPaySchema,
    quote: z.string().min(1).nullable(),
    origin: z.enum(FACT_ORIGINS),
  })
  .refine((fact) => fact.origin === "source-field" || fact.quote !== null);
/** Presentation projections of the owning public contracts; untrusted bridge data is parsed once. */
const DiscoveryJobSchema = z.object({
  id: z.string(),
  title: z.string(),
  employer: optionalText,
  checkedAt: optionalText,
  freshness: optionalText,
  applicationUrl: optionalText,
  workMode: optionalText,
  employmentType: optionalText,
  postedAt: optionalText,
  deadline: optionalText,
  location: z.object({ display: optionalText }).nullish(),
  source: z
    .object({ organization: optionalText, sourceUrl: optionalText })
    .nullish(),
  compensation: z
    .object({ provenance: optionalText, display: optionalText })
    .nullish(),
  facts: z.object({ pay: DiscoveryPayFactSchema.nullish() }).nullish(),
  attributes: z
    .object({
      workMode: z
        .object({ value: optionalText, basis: optionalText })
        .nullish(),
    })
    .nullish(),
});
const DiscoveryEventSchema = z.object({
  id: z.string(),
  name: z.string(),
  imagePath: optionalText,
  imageAlt: optionalText,
  imageSourceUrl: optionalText,
  host: optionalText,
  venue: optionalText,
  dateOrCadence: optionalText,
  nextDate: optionalText,
  audience: optionalText,
  type: optionalText,
  checkedAt: optionalText,
  sourceUrl: optionalText,
  detailUrl: optionalText,
  source: z.object({ organization: optionalText }).nullish(),
});
const DiscoveryPayloadSchema = z
  .object({
    jobs: z.array(DiscoveryJobSchema).max(50).optional(),
    events: z.array(DiscoveryEventSchema).max(50).optional(),
    pagination: z
      .object({
        totalMatching: z.number().int().nonnegative().optional(),
        nextCursor: optionalText,
        nextOffset: z.number().int().nonnegative().nullish(),
      })
      .nullish(),
    coverage: z
      .object({ checkedAt: optionalText, generatedAt: optionalText })
      .nullish(),
    interpreted: z.object({ interpretation: optionalText }).nullish(),
    unavailable: z
      .array(z.object({ kind: z.enum(["job", "event"]), id: z.string() }))
      .optional(),
  })
  .refine((data) => data.jobs !== undefined || data.events !== undefined)
  .transform((data) => ({
    ...data,
    jobs: data.jobs ?? [],
    events: data.events ?? [],
    unavailable: data.unavailable ?? [],
    kind:
      data.jobs !== undefined && data.events !== undefined
        ? "shortlist"
        : data.jobs !== undefined
          ? "jobs"
          : "events",
  }));
type DiscoveryData = z.infer<typeof DiscoveryPayloadSchema>;
type DiscoveryJob = z.infer<typeof DiscoveryJobSchema>;
type DiscoveryEvent = z.infer<typeof DiscoveryEventSchema>;

const JobCriteriaSchema = z.object({
  query: z.string().optional(),
  location: z.string().optional(),
  opportunityKind: z.string().optional(),
  sector: z.string().optional(),
  workMode: z.string().optional(),
  employmentType: z.string().optional(),
  sourceTier: z.string().optional(),
  minPay: z.number().optional(),
  compensationPeriod: z.string().optional(),
  minAnnualPay: z.number().optional(),
  payDisclosed: z.boolean().optional(),
  noDegreeRequired: z.boolean().optional(),
  seniority: z.string().optional(),
  skill: z.string().optional(),
  newSince: z.string().optional(),
  sort: z.string().optional(),
  limit: z.number().optional(),
});
const EventCriteriaSchema = z.object({
  query: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  host: z.string().optional(),
  type: z.string().optional(),
  limit: z.number().optional(),
});
type Criteria = z.infer<typeof JobCriteriaSchema> &
  z.infer<typeof EventCriteriaSchema> & { cursor?: string; offset?: number };

function text(value: string | null | undefined): string {
  return value?.trim() ?? "";
}
function count(value: number | null | undefined): number | null {
  return value ?? null;
}

/** Facts power the public pay filters; legacy compensation may omit description pay. */
function payText(job: DiscoveryJob): string {
  const pay = job.facts?.pay?.value;
  if (pay) {
    let format: Intl.NumberFormat;
    try {
      format = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: pay.currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 20,
      });
    } catch {
      // The owning contract permits any three-character code; never invent one.
      return text(job.facts?.pay?.quote) || "Pay stated; currency unknown";
    }
    const amount =
      pay.min !== null && pay.max !== null
        ? pay.min === pay.max
          ? format.format(pay.min)
          : `${format.format(pay.min)}–${format.format(pay.max)}`
        : pay.min !== null
          ? `From ${format.format(pay.min)}`
          : pay.max !== null
            ? `Up to ${format.format(pay.max)}`
            : null;
    if (amount) return `${amount} per ${pay.period}`;
  }
  return job.compensation?.provenance === "disclosed"
    ? text(job.compensation.display) || "Pay disclosed in posting"
    : "Pay unknown";
}

/** Source URLs are data, never executable code or credential-bearing navigation. */
export function safeDiscoveryUrl(
  value: string | null | undefined,
): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function extractDiscoveryData(
  result: Pick<CallToolResult, "content" | "structuredContent" | "isError">,
): DiscoveryData | null {
  if (result.isError) return null;
  const structured = DiscoveryPayloadSchema.safeParse(result.structuredContent);
  if (structured.success) return structured.data;
  for (const block of result.content ?? []) {
    if (block.type !== "text") continue;
    try {
      const parsed = DiscoveryPayloadSchema.safeParse(JSON.parse(block.text));
      if (parsed.success) return parsed.data;
    } catch {
      /* Text fallback may contain prose. */
    }
  }
  return null;
}

/** Preserve approved filters while paging; never forward IDs, arbitrary metadata, or records. */
export function discoveryCriteria(
  kind: Kind,
  input: McpUiToolInputNotification["params"]["arguments"],
): Criteria {
  const parsed = (
    kind === "jobs" ? JobCriteriaSchema : EventCriteriaSchema
  ).safeParse(input);
  return parsed.success ? parsed.data : {};
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  value?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

export function startDiscoveryApp(): App {
  const app = new App({ name: "Buffalo Projects discovery", version: "1.0.0" });
  const root = document.getElementById("root")!;
  const status = document.getElementById("status")!;
  const results = document.getElementById("results")!;
  const coverage = document.getElementById("coverage")!;
  const filters = document.getElementById("filters")!;
  const form = document.querySelector<HTMLFormElement>("#search-form")!;
  const refinement =
    document.querySelector<HTMLDetailsElement>("#refine-search")!;
  const kindInput = document.querySelector<HTMLSelectElement>("#kind")!;
  const queryInput = document.querySelector<HTMLInputElement>("#query")!;
  const search = document.querySelector<HTMLButtonElement>("#search")!;
  const next = document.querySelector<HTMLButtonElement>("#next")!;
  let connected = false;
  let pending = false;
  let generation = 0;
  let kind: Kind = "jobs";
  let lastCriteria: Criteria = {};
  let nextPage: string | number | null = null;
  let carouselObserver: ResizeObserver | null = null;

  function controls(): void {
    search.disabled = !connected || pending;
    next.disabled = !connected || pending || nextPage === null;
    kindInput.disabled = pending;
    for (const control of form.querySelectorAll<
      HTMLInputElement | HTMLSelectElement
    >("input, select"))
      control.disabled = pending;
    root.setAttribute("aria-busy", String(pending));
    search.textContent = pending ? "Searching…" : "Search";
  }
  function message(value: string, error = false): void {
    status.textContent = value;
    status.setAttribute("data-error", String(error));
    if (error) refinement.open = true;
  }
  function labeledInput(
    label: string,
    id: string,
    type: string,
    value = "",
  ): void {
    const wrapper = node("label", "", label);
    const input = node("input");
    input.id = id;
    input.type = type;
    input.value = value;
    if (type === "text") input.maxLength = 120;
    wrapper.append(input);
    filters.append(wrapper);
  }
  function renderFilters(): void {
    filters.replaceChildren();
    if (kind === "jobs") {
      const label = node("label", "", "Work mode");
      const select = node("select");
      select.id = "work-mode";
      for (const [value, name] of [
        ["", "Any work mode"],
        ["remote", "Remote"],
        ["hybrid", "Hybrid"],
        ["onsite", "On site"],
      ]) {
        const option = node("option", "", name);
        option.value = value ?? "";
        select.append(option);
      }
      select.value = text(lastCriteria["workMode"]);
      label.append(select);
      filters.append(label);
      const checkLabel = node("label", "check");
      const check = node("input");
      check.type = "checkbox";
      check.id = "pay-disclosed";
      check.checked = lastCriteria["payDisclosed"] === true;
      checkLabel.append(check, document.createTextNode("Pay disclosed"));
      filters.append(checkLabel);
    } else {
      labeledInput("From", "from", "date", text(lastCriteria["from"]));
      labeledInput("Through", "to", "date", text(lastCriteria["to"]));
      labeledInput("Organizer", "host", "text", text(lastCriteria["host"]));
    }
  }
  function link(
    label: string,
    value: string | null | undefined,
    className = "",
  ): HTMLAnchorElement | null {
    const url = safeDiscoveryUrl(value);
    if (!url) return null;
    const anchor = node("a", className, label);
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.title = `Open ${new URL(url).hostname}`;
    if (className === "action-link") {
      const arrow = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg",
      );
      arrow.setAttribute("viewBox", "0 0 24 24");
      arrow.setAttribute("width", "16");
      arrow.setAttribute("height", "16");
      arrow.setAttribute("aria-hidden", "true");
      arrow.setAttribute("fill", "none");
      arrow.setAttribute("stroke", "currentColor");
      arrow.setAttribute("stroke-width", "1.5");
      arrow.setAttribute("stroke-linecap", "round");
      arrow.setAttribute("stroke-linejoin", "round");
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("d", "M5 12h14m-6-6 6 6-6 6");
      arrow.append(path);
      anchor.append(arrow);
    }
    anchor.addEventListener("click", (event) => {
      if (!connected) return;
      event.preventDefault();
      void app
        .openLink({ url }, { timeout: 20_000 })
        .then((response) => {
          if (response.isError)
            message(
              "The host could not open this source. Use its link in the conversation.",
              true,
            );
        })
        .catch(() =>
          message(
            "The host could not open this source. Use its link in the conversation.",
            true,
          ),
        );
    });
    return anchor;
  }
  function details(rows: Array<[string, string]>): HTMLElement | null {
    const present = rows.filter(([, value]) => value);
    if (!present.length) return null;
    const detail = node("details");
    detail.append(node("summary", "", "Listing details"));
    const list = node("dl");
    for (const [label, value] of present)
      list.append(node("dt", "", label), node("dd", "", value));
    detail.append(list);
    return detail;
  }
  function organization(name: string, place: string): HTMLElement {
    const group = node("div", "organization");
    const words = name.split(/\s+/u).filter(Boolean);
    const initials =
      words.length === 1
        ? Array.from(words[0]!).slice(0, 2).join("")
        : words
            .slice(0, 2)
            .map((word) => Array.from(word)[0])
            .join("");
    if (initials) {
      const mark = node("span", "organization-mark", initials);
      mark.setAttribute("aria-hidden", "true");
      group.append(mark);
    }
    const info = node("div");
    info.append(node("p", "identity", name), node("p", "location", place));
    group.append(info);
    return group;
  }
  function eventSchedule(raw: string): string {
    const parts = /^(\d{4}-\d{2}-\d{2})(?:\s+(.+))?$/u.exec(raw);
    if (!parts) return raw;
    const date = new Date(`${parts[1]}T12:00:00Z`);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== parts[1]
    )
      return raw;
    const label = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
    return parts[2] ? `${label} · ${parts[2]}` : label;
  }
  const media = z
    .record(
      z.string(),
      z.string().regex(/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/u),
    )
    .parse(
      JSON.parse(
        document.querySelector<HTMLTemplateElement>("#discovery-media")!.content
          .textContent ?? "{}",
      ),
    );
  function eventMedia(event: DiscoveryEvent): HTMLElement {
    const figure = node("figure", "event-media");
    const supplied = text(event.imagePath);
    const image = node("img");
    const recognized =
      Object.hasOwn(media, supplied) && Boolean(text(event.imageAlt));
    figure.dataset["artwork"] = String(recognized);
    image.src = media[recognized ? supplied : "/landing/buffalo-dusk.png"]!;
    image.alt = recognized
      ? text(event.imageAlt)
      : "Buffalo Projects city illustration";
    image.width = 640;
    image.height = 400;
    image.decoding = "async";
    figure.append(image);
    const caption = node("figcaption");
    const credit = recognized
      ? link("Image source", event.imageSourceUrl)
      : null;
    if (credit) caption.append(credit);
    else
      caption.textContent = recognized
        ? "Published event artwork"
        : "City illustration";
    figure.append(caption);
    return figure;
  }
  function renderJob(job: DiscoveryJob): HTMLElement {
    const row = node("li", "result");
    row.dataset["kind"] = "job";
    const body = node("div", "result-body");
    const source = job.source;
    const location = job.location;
    const heading = node("div", "result-heading");
    heading.append(
      node("h2", "", text(job["title"]) || "Untitled opening"),
      node("p", "category", "Job"),
    );
    body.append(heading);
    body.append(
      organization(text(job["employer"]), text(location?.["display"])),
    );
    body.append(node("p", "detail", payText(job)));
    const mode = job.attributes?.workMode;
    const modeText = mode
      ? `${text(mode["value"])}${mode["basis"] === "classified" ? " (classified)" : ""}`
      : text(job["workMode"]);
    const detail = details([
      ["Work mode", modeText],
      ["Schedule", text(job["employmentType"]).replaceAll("_", " ")],
      ["Posted", text(job["postedAt"]) || "Unknown"],
      ["Deadline", text(job["deadline"]) || "Unknown"],
    ]);
    const provenance = detail ?? body;
    provenance.append(
      node(
        "p",
        "meta",
        `Source: ${text(source?.["organization"]) || "Unknown"} · Checked: ${text(job["checkedAt"]) || "Unknown"}`,
      ),
    );
    if (text(job["freshness"]))
      provenance.append(
        node("p", "meta", `Freshness: ${text(job["freshness"])}`),
      );
    if (detail) body.append(detail);
    const links = node("div", "links");
    const posting = link("Open posting", job["applicationUrl"], "action-link");
    const sourceLink = link(
      "Credited source",
      source?.["sourceUrl"],
      "source-link",
    );
    if (posting) links.append(posting);
    if (sourceLink) (detail ?? body).append(sourceLink);
    row.append(body, links);
    return row;
  }
  function renderEvent(event: DiscoveryEvent): HTMLElement {
    const row = node("li", "result");
    row.dataset["kind"] = "event";
    const body = node("div", "result-body");
    const heading = node("div", "result-heading");
    heading.append(
      node("h2", "", text(event["name"]) || "Untitled event"),
      node("p", "category", "Event"),
    );
    body.append(heading);
    body.append(organization(text(event["host"]), text(event["venue"])));
    body.append(
      node(
        "p",
        "detail",
        eventSchedule(text(event["dateOrCadence"])) || "Date not stated",
      ),
    );
    const detail = details([
      ["Date as listed", text(event["dateOrCadence"])],
      ["Next date", text(event["nextDate"]) || "Unknown"],
      ["Audience", text(event["audience"])],
      ["Type", text(event["type"])],
    ]);
    // The legacy Events service stamps artifact generation as checkedAt.
    // Neither shortlist nor subsequent searches prove a source observation.
    const source = event.source;
    const provenance = detail ?? body;
    provenance.append(
      node(
        "p",
        "meta",
        `Source: ${text(source?.["organization"]) || text(event["host"]) || "Unknown"} · Checked: Unknown`,
      ),
    );
    if (detail) body.append(detail);
    const links = node("div", "links");
    const organizer = link(
      "Confirm with organizer",
      event["sourceUrl"],
      "action-link",
    );
    const detailLink = link("Event details", event["detailUrl"], "source-link");
    if (organizer) links.append(organizer);
    if (detailLink) links.append(detailLink);
    const content = node("div", "event-content");
    content.append(body, links);
    row.append(eventMedia(event), content);
    return row;
  }
  function render(data: DiscoveryData): void {
    carouselObserver?.disconnect();
    carouselObserver = null;
    results.replaceChildren();
    if (data.events.length) {
      const section = node("section", "event-section");
      section.setAttribute("aria-label", "Events");
      const list = node("ul", "event-list");
      list.append(...data.events.map(renderEvent));
      section.append(list);
      results.append(section);
    }
    if (data.jobs.length) {
      const section = node("section", "job-section");
      const header = node("div", "collection-heading");
      header.append(node("h2", "", "Open roles"));
      const navigation = node("div", "carousel-controls");
      const list = node("ul", "job-carousel");
      list.setAttribute("aria-label", "Job opportunities");
      list.tabIndex = 0;
      list.append(...data.jobs.map(renderJob));
      for (const [direction, label] of [
        [-1, "Previous jobs"],
        [1, "Next jobs"],
      ] as const) {
        const button = node("button", "carousel-button");
        button.type = "button";
        button.setAttribute("aria-label", label);
        const icon = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("width", "18");
        icon.setAttribute("height", "18");
        icon.setAttribute("aria-hidden", "true");
        icon.setAttribute("fill", "none");
        icon.setAttribute("stroke", "currentColor");
        icon.setAttribute("stroke-width", "1.5");
        const path = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "path",
        );
        path.setAttribute(
          "d",
          direction === 1 ? "m9 6 6 6-6 6" : "m15 6-6 6 6 6",
        );
        icon.append(path);
        button.append(icon);
        button.addEventListener("click", () =>
          list.scrollBy({
            left: direction * (list.clientWidth * 0.9),
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
              ? "auto"
              : "smooth",
          }),
        );
        navigation.append(button);
      }
      const updateNavigation = () => {
        const buttons = navigation.querySelectorAll("button");
        buttons[0]!.disabled = list.scrollLeft <= 1;
        buttons[1]!.disabled =
          list.scrollLeft + list.clientWidth >= list.scrollWidth - 1;
        navigation.hidden = list.scrollWidth <= list.clientWidth;
      };
      list.addEventListener("scroll", updateNavigation, { passive: true });
      carouselObserver = new ResizeObserver(updateNavigation);
      carouselObserver.observe(list);
      header.append(navigation);
      section.append(header, list);
      results.append(section);
      requestAnimationFrame(updateNavigation);
    }
    const returned = data.jobs.length + data.events.length;
    if (!returned) refinement.open = true;
    const total = count(data.pagination?.["totalMatching"]);
    message(
      returned
        ? data.kind === "shortlist"
          ? `${returned} selected ${returned === 1 ? "opportunity" : "opportunities"}`
          : `Showing ${returned}${total !== null ? ` of ${total} matching` : ""} ${kind}`
        : "No current opportunities matched. Try broader words or fewer filters.",
    );
    if (data.unavailable.length) {
      const note = node(
        "p",
        "note",
        `${data.unavailable.length} selected ${data.unavailable.length === 1 ? "listing is" : "listings are"} no longer available in the current public index.`,
      );
      results.append(note);
    }
    const interpretation = text(data.interpreted?.["interpretation"]);
    const generated = text(data.coverage?.["generatedAt"]);
    coverage.textContent = [
      interpretation ? `Understood as: ${interpretation}` : "",
      generated ? `Index generated: ${generated}` : "",
      "Confirm availability and details at the source before applying or registering.",
    ]
      .filter(Boolean)
      .join(" · ");
    nextPage =
      data.kind === "shortlist"
        ? null
        : kind === "jobs"
          ? text(data.pagination?.["nextCursor"]) || null
          : count(data.pagination?.["nextOffset"]);
    next.hidden = nextPage === null;
    controls();
  }
  function receive(result: CallToolResult): void {
    generation++;
    pending = false;
    const data = extractDiscoveryData(result);
    if (!data) {
      message(
        "These results could not be displayed. Read the text results in the conversation or search again.",
        true,
      );
      controls();
      return;
    }
    if (data.kind !== "shortlist")
      kind = data.kind === "events" ? "events" : "jobs";
    else if (!data.jobs.length && data.events.length) kind = "events";
    kindInput.value = kind;
    renderFilters();
    render(data);
  }
  async function request(criteria: Criteria): Promise<void> {
    const ownGeneration = ++generation;
    pending = true;
    message(`Searching ${kind}…`);
    controls();
    try {
      const result = await app.callServerTool(
        {
          name: kind === "jobs" ? "search_jobs" : "search_events",
          arguments: criteria,
        },
        { timeout: 20_000 },
      );
      if (ownGeneration !== generation) return;
      const data = extractDiscoveryData(result);
      if (!data) throw new Error("Invalid result");
      lastCriteria = discoveryCriteria(kind, criteria);
      pending = false;
      render(data);
    } catch {
      if (ownGeneration !== generation) return;
      pending = false;
      message(
        "Search could not finish. Try again, or ask for text results in the conversation.",
        true,
      );
      controls();
    }
  }
  kindInput.addEventListener("change", () => {
    kind = kindInput.value === "events" ? "events" : "jobs";
    lastCriteria = {};
    nextPage = null;
    next.hidden = true;
    renderFilters();
    controls();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!connected || pending) return;
    const criteria: Criteria = { ...lastCriteria, limit: 5 };
    delete criteria["query"];
    if (queryInput.value.trim()) criteria["query"] = queryInput.value.trim();
    if (kind === "jobs") {
      delete criteria["workMode"];
      delete criteria["payDisclosed"];
      const mode =
        document.querySelector<HTMLSelectElement>("#work-mode")!.value;
      if (mode) criteria["workMode"] = mode;
      if (document.querySelector<HTMLInputElement>("#pay-disclosed")!.checked)
        criteria["payDisclosed"] = true;
    } else {
      const dateKeys = ["from", "to", "host"] satisfies Array<
        keyof z.infer<typeof EventCriteriaSchema>
      >;
      for (const key of dateKeys) {
        delete criteria[key];
        const value = document
          .querySelector<HTMLInputElement>(`#${key}`)!
          .value.trim();
        if (value) criteria[key] = value;
      }
      if (
        criteria["from"] &&
        criteria["to"] &&
        String(criteria["from"]) > String(criteria["to"])
      ) {
        message("The end date must be on or after the start date.", true);
        return;
      }
      criteria["offset"] = 0;
    }
    void request(criteria);
  });
  next.addEventListener("click", () => {
    if (!connected || pending || nextPage === null) return;
    void request({
      ...lastCriteria,
      [kind === "jobs" ? "cursor" : "offset"]: nextPage,
    });
  });
  function hostContext(context: McpUiHostContext): void {
    if (context.theme) applyDocumentTheme(context.theme);
    if (context.styles?.variables)
      applyHostStyleVariables(context.styles.variables);
  }
  app.ontoolinput = ({ arguments: args }) => {
    // Renderer input contains only IDs; it must never become search criteria.
    if (Array.isArray(args?.["jobs"]) || Array.isArray(args?.["events"]))
      return;
    lastCriteria = discoveryCriteria(kind, args);
    queryInput.value = text(lastCriteria["query"]);
    renderFilters();
  };
  app.ontoolresult = (result) =>
    receive({ ...result, content: result.content ?? [] });
  app.ontoolcancelled = () => {
    generation++;
    pending = false;
    message("The search was cancelled. Try another search.", true);
    controls();
  };
  app.onhostcontextchanged = hostContext;
  app.onerror = () => {
    if (pending) {
      generation++;
      pending = false;
      message(
        "The connection was interrupted. Try again or use the conversation's text results.",
        true,
      );
      controls();
    }
  };
  renderFilters();
  void app
    .connect(undefined, { timeout: 20_000 })
    .then(() => {
      connected = true;
      const context = app.getHostContext();
      if (context) hostContext(context);
      controls();
    })
    .catch(() => {
      message(
        "Interactive search is unavailable in this host. Use the text results and source links in the conversation.",
        true,
      );
      controls();
    });
  return app;
}

startDiscoveryApp();
