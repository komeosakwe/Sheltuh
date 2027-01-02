/**
 * The content board (/admin/content; docs/architecture-content-board.md):
 * content ideas, scripts, posts and their publishing schedule in one place,
 * grouped into campaigns. Shared by the API (lib/server/handlers/content-board.ts)
 * and the page (components/admin/content/). Pure: no I/O.
 *
 * Nothing here posts to a social network or sends email.
 */
import { weekStart } from "./analytics-format";
import { campaignValue } from "./campaign-links";
import { addDays, salesDay } from "./sales";
import { localToUtcIso, wallClockParts } from "./time-zones";

export const CONTENT_STAGES = ["idea", "script", "ready", "scheduled", "posted"] as const;
export type ContentStage = (typeof CONTENT_STAGES)[number];
export const STAGE_LABELS: Record<ContentStage, string> = { idea: "Idea", script: "Script", ready: "Ready", scheduled: "Scheduled", posted: "Posted" };

export const CONTENT_KINDS = ["post", "reel", "story", "email", "blog"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];
export const KIND_LABELS: Record<ContentKind, string> = { post: "Post", reel: "Reel or video", story: "Story", email: "Email", blog: "Blog" };

export const CONTENT_CHANNELS = ["instagram", "tiktok", "facebook", "email", "website", "other"] as const;
export type ContentChannel = (typeof CONTENT_CHANNELS)[number];
export const CHANNEL_LABELS: Record<ContentChannel, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  facebook: "Facebook",
  email: "Email",
  website: "Website",
  other: "Other",
};

/** Field lengths, as the database checks them. */
export const CONTENT_MAX = { title: 200, script: 10_000, notes: 5000, url: 600, campaignName: 120, goal: 500 } as const;
/** Events a campaign can be for. */
export const MAX_CAMPAIGN_EVENTS = 20;

/** The board shows and takes times in Melbourne; the database keeps UTC. */
export const CONTENT_TIME_ZONE = "Australia/Melbourne";

export interface ContentPerson {
  id: string;
  name: string;
}

export interface ContentEventRef {
  id: string;
  title: string;
  slug: string;
  startsAt: string;
}

/** What an item's tracking link has brought in: the organiser analytics counts (no new tracking). */
export interface ContentResults {
  label: string;
  views: number;
  ticketsSold: number;
}

export interface ContentItem {
  id: string;
  title: string;
  kind: ContentKind;
  channel: ContentChannel;
  stage: ContentStage;
  eventId: string | null;
  campaignId: string | null;
  campaignUrl: string;
  trackingLinkId: string | null;
  script: string;
  /** ISO, UTC. */
  scheduledAt: string | null;
  postedUrl: string;
  ownerId: string | null;
  notes: string;
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Only with a tracking link. */
  results: ContentResults | null;
}

export interface ContentCampaign {
  id: string;
  name: string;
  goal: string;
  startsOn: string | null;
  endsOn: string | null;
  eventIds: string[];
  version: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContentBoard {
  me: string;
  /** Admin and sales accounts: who can own an item. */
  team: ContentPerson[];
  items: ContentItem[];
  campaigns: ContentCampaign[];
  /** Every event an item or campaign is linked to. */
  events: ContentEventRef[];
}

export interface TrackingLinkChoice {
  id: string;
  label: string;
}

/** What the item sheet saves. */
export interface ContentItemInput {
  title: string;
  kind: ContentKind;
  channel: ContentChannel;
  stage: ContentStage;
  eventId: string | null;
  campaignId: string | null;
  campaignUrl: string;
  trackingLinkId: string | null;
  script: string;
  scheduledAt: string | null;
  postedUrl: string;
  ownerId: string | null;
  notes: string;
}

export interface ContentCampaignInput {
  name: string;
  goal: string;
  startsOn: string | null;
  endsOn: string | null;
  eventIds: string[];
}

export const isStage = (value: unknown): value is ContentStage => CONTENT_STAGES.some((stage) => stage === value);
export const isKind = (value: unknown): value is ContentKind => CONTENT_KINDS.some((kind) => kind === value);
export const isChannel = (value: unknown): value is ContentChannel => CONTENT_CHANNELS.some((channel) => channel === value);

/** The stage before or after, or null at either end. */
export function nextStage(stage: ContentStage, by: 1 | -1): ContentStage | null {
  return CONTENT_STAGES[CONTENT_STAGES.indexOf(stage) + by] ?? null;
}

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const;
/** The pages a campaign link may open: the home page or an event's page. */
const CAMPAIGN_PATH = /^\/(events\/[a-z0-9]+(-[a-z0-9]+)*)?$/;

/**
 * A campaign link as the Campaign links page makes it, as it's stored (the
 * parsed, normalised address), or null when it isn't one: the site's own
 * address (`origin`), the home page or an event's page (/events/{slug}),
 * utm_source, utm_medium and utm_campaign (utm_content optional) in the shape
 * analytics keeps, and nothing else: no other parameter, fragment, sign-in
 * or backslash. "" (none) stays "".
 */
export function campaignUrl(url: string, origin: string): string | null {
  if (url === "") return "";
  if (url.includes("\\")) return null;
  let parsed: URL;
  let site: URL;
  try {
    parsed = new URL(url);
    site = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.origin !== site.origin || parsed.hash || parsed.username || parsed.password || !CAMPAIGN_PATH.test(parsed.pathname)) return null;
  const keys = [...parsed.searchParams.keys()];
  if (keys.some((key) => !UTM_KEYS.some((utm) => utm === key)) || new Set(keys).size !== keys.length) return null;
  for (const key of UTM_KEYS) {
    const value = parsed.searchParams.get(key);
    if (value === null) {
      if (key !== "utm_content") return null;
      continue;
    }
    if (!value || campaignValue(value) !== value) return null;
  }
  return parsed.href;
}

/** Whether `url` is a campaign link (campaignUrl). */
export const isCampaignUrl = (url: string, origin: string) => campaignUrl(url, origin) !== null;

/** The utm_campaign of a campaign link, for finding it in usage analytics. */
export function campaignTag(url: string): string | null {
  try {
    return new URL(url).searchParams.get("utm_campaign");
  } catch {
    return null;
  }
}

/** A posted link as it's stored (normalised), or null: https, any site, no sign-in, no backslash. "" (none) stays "". */
export function postedUrl(url: string): string | null {
  if (url === "") return "";
  if (url.includes("\\")) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && parsed.hostname.includes(".") ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Whether `url` is a posted link (postedUrl). */
export const isPostedUrl = (url: string) => postedUrl(url) !== null;

/** The medium a link gets for each kind, as the Campaign links page suggests them. */
const MEDIUM_FOR: Record<ContentKind, string> = { post: "post", reel: "post", story: "story", email: "newsletter", blog: "blog" };
const SOURCE_FOR: Record<ContentChannel, string> = { instagram: "instagram", tiktok: "tiktok", facebook: "facebook", email: "email", website: "website", other: "other" };

/** A campaign link's parts suggested from the item: filled in on the Campaign links page's rules. */
export function suggestedLinkParts(item: { channel: ContentChannel; kind: ContentKind; title: string }, campaignName: string | null) {
  return {
    source: SOURCE_FOR[item.channel],
    medium: MEDIUM_FOR[item.kind],
    campaign: campaignValue(campaignName ?? "") || campaignValue(item.title) || "content",
    content: campaignValue(item.title),
  };
}

/** `iso` as the date and time inputs show it in Melbourne. */
export function melbourneInputParts(iso: string): { date: string; time: string } {
  return wallClockParts(iso, CONTENT_TIME_ZONE);
}

/** A Melbourne date and time as UTC ISO. */
export function melbourneToIso(date: string, time: string): string {
  return localToUtcIso(date, time, CONTENT_TIME_ZONE);
}

/** The Melbourne day (YYYY-MM-DD) of an instant. */
export const melbourneDay = (iso: string) => salesDay(iso);

const TIME = new Intl.DateTimeFormat("en-AU", { timeZone: CONTENT_TIME_ZONE, hour: "numeric", minute: "2-digit", hour12: true });
const DAY_PARTS = new Intl.DateTimeFormat("en-AU", { timeZone: CONTENT_TIME_ZONE, weekday: "short", day: "numeric", month: "short" });

/** "9:30 am" in Melbourne. */
export const timeText = (iso: string) => TIME.format(new Date(iso)).replace(/\s?([ap])m$/i, " $1m").toLowerCase();
const LONG_DAY = new Intl.DateTimeFormat("en-AU", { timeZone: CONTENT_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** "Friday 9 January 2027, 9:30 am" in Melbourne: the day in words, whatever order the browser's date field uses. */
export const longWhenText = (iso: string) => `${LONG_DAY.format(new Date(iso)).replace(",", "")}, ${timeText(iso)}`;

/** "Fri 9 Jan, 9:30 am" in Melbourne. */
export function whenText(iso: string): string {
  const parts = Object.fromEntries(DAY_PARTS.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.weekday} ${parts.day} ${parts.month}, ${timeText(iso)}`;
}

/** The days a month view shows: whole weeks, Monday first, covering `month` (YYYY-MM). */
export function monthDays(month: string): string[] {
  const first = `${month}-01`;
  const start = weekStart(first);
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const days: string[] = [];
  for (let day = start; day <= last || days.length % 7 !== 0; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The seven days of the week starting `monday`. */
export { weekStart };
export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

/** The month (YYYY-MM) `by` months from `month`. */
export function addMonths(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

/** Items on the calendar: scheduled or posted with a time, by Melbourne day, each day's in time order. */
export function itemsByDay(items: readonly ContentItem[]): Map<string, ContentItem[]> {
  const days = new Map<string, ContentItem[]>();
  const shown = items.filter((item) => item.scheduledAt && (item.stage === "scheduled" || item.stage === "posted"));
  shown.sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!) || a.title.localeCompare(b.title));
  for (const item of shown) {
    const day = melbourneDay(item.scheduledAt!);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return days;
}

export interface ContentFilters {
  channel: ContentChannel | "all";
  stage: ContentStage | "all";
  /** A campaign's id, "none" or "all". */
  campaign: string;
  /** An account's id, "none" or "all". */
  owner: string;
  /** An event's id or "all". */
  event: string;
}

export const NO_FILTERS: ContentFilters = { channel: "all", stage: "all", campaign: "all", owner: "all", event: "all" };

export function filterItems(items: readonly ContentItem[], f: ContentFilters): ContentItem[] {
  const match = (value: string | null, want: string) => want === "all" || (want === "none" ? value === null : value === want);
  return items.filter(
    (item) =>
      (f.channel === "all" || item.channel === f.channel) &&
      (f.stage === "all" || item.stage === f.stage) &&
      match(item.campaignId, f.campaign) &&
      match(item.ownerId, f.owner) &&
      (f.event === "all" || item.eventId === f.event),
  );
}

/** The List's order: scheduled ones by time (soonest first), then the rest, newest change first. */
export function listOrder(items: readonly ContentItem[]): ContentItem[] {
  return [...items].sort((a, b) => {
    if (a.scheduledAt && b.scheduledAt) return a.scheduledAt.localeCompare(b.scheduledAt);
    if (a.scheduledAt) return -1;
    if (b.scheduledAt) return 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}
