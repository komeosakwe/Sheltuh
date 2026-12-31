import { cache } from "react";
import type { PublicEvent } from "@/lib/api/public-events";
import type { PublicOrganiserProfile } from "@/lib/api/types";
import { getDeps, type Deps } from "./deps";
import { redactForLog } from "./email-address";
import { readPublicEventBySlug } from "./handlers/public-events";
import { readPublicOrganiserProfile } from "./handlers/public-organisers";
import { isEventSlug } from "./share-metadata";

/**
 * Live mode's server-side reads for the public pages' own HTML
 * (/events/[slug] and /organisers/[organiserId]), so a search engine reads the
 * event or the profile without running the page's script. Each is the read
 * behind the page's own API route, under the same rule:
 *
 *   - an event: readPublicEventBySlug, as GET /api/events/slug/{slug}
 *     (`slug = $1 and status = 'published'`);
 *   - an organiser: readPublicOrganiserProfile, as
 *     GET /api/organisers/{id or slug}/profile (`status = 'approved'`).
 *
 * So the HTML holds exactly what that route answers to anyone, signed in or
 * not: nothing about the visitor, no attendee, buyer or contact details. The
 * page then loads the same route in the browser as before (what's left to buy
 * is as fresh as that answer, never the cached HTML's).
 *
 * A read that fails (a database error, or no database configured) is
 * `unavailable`, logged without details: the page then renders as it did
 * before these reads, loading in the browser, never a 500.
 */

/** What a page's server render got: the public answer, that there is none to show, or that it couldn't be read. */
export type PageRead<T> =
  | { status: "found"; value: T; /** When it was read (ms since the epoch): the clock the HTML was rendered against. */ readAt: number }
  | { status: "not-found" }
  | { status: "unavailable" };

/** What the reads need from the outside world. */
export type PageReadDeps = Pick<Deps, "db" | "defer">;

/** The value as the API route sends it (JSON): plain data a client component can take as a prop, nothing else. */
function asSent<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Names the read if part of it has to be reported (lib/server/event-groups.ts): the page's own path, no host. */
function pageRequest(path: string): Request {
  return new Request(new URL(path, "http://page.invalid"));
}

async function readPage<T>(
  what: string,
  deps: () => PageReadDeps,
  read: (deps: PageReadDeps) => Promise<T | null>,
): Promise<PageRead<T>> {
  try {
    const value = await read(deps());
    return value === null ? { status: "not-found" } : { status: "found", value: asSent(value), readAt: Date.now() };
  } catch (err) {
    console.error(`${what} page rendered without its content:`, redactForLog(err instanceof Error ? err.message : "unknown error"));
    return { status: "unavailable" };
  }
}

/** A published event for its page's server render (anything else: `not-found`, with no query for a slug no event can have). */
export async function readEventPage(slug: string, deps: () => PageReadDeps = getDeps): Promise<PageRead<PublicEvent>> {
  if (!isEventSlug(slug)) return { status: "not-found" };
  return readPage("Event", deps, (d) => readPublicEventBySlug(slug, pageRequest(`/events/${slug}`), d));
}

/**
 * An approved organiser's public profile for its page's server render, by the
 * id or the slug in the page's address (anything else: `not-found`).
 */
export async function readOrganiserPage(
  idOrSlug: string,
  deps: () => PageReadDeps = getDeps,
): Promise<PageRead<PublicOrganiserProfile>> {
  return readPage("Organiser", deps, (d) =>
    readPublicOrganiserProfile(idOrSlug, pageRequest(`/organisers/${encodeURIComponent(idOrSlug)}`), d),
  );
}

/** readEventPage, once per server render (React `cache`). */
export const readLiveEventPage = cache((slug: string) => readEventPage(slug));

/** readOrganiserPage, once per server render (React `cache`). */
export const readLiveOrganiserPage = cache((idOrSlug: string) => readOrganiserPage(idOrSlug));
