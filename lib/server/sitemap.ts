import type { SitemapEntries } from "@/lib/sitemap";
import type { Db } from "./db";
import { organiserSlugOf } from "./records";

/**
 * Live mode's read for the sitemap (app/sitemap.ts): the address keys of the
 * pages anyone can open, under the pages' own visibility rules, and nothing
 * else about them.
 *
 *   - events: `status = 'published'`, as the event page and
 *     GET /api/events/slug/{slug}, and not ended (`ends_at > now()`, the
 *     feed's `upcoming` rule): soonest first, served by
 *     events_status_ends_idx. An ended event keeps its page, but it is no
 *     longer something to send a search engine to.
 *   - organisers: `status = 'approved'`, as the profile page and
 *     GET /api/organisers/{id}/profile (organisers_status_updated_idx),
 *     with at least one published event, ended or not (an `exists` on
 *     events_organiser_created_idx): a host with nothing published has an
 *     empty profile, not a page to send a search engine to. Listed at their
 *     page's address: the slug, or the id on a database without
 *     20270104000000_organiser_slugs.sql (organiserSlugOf).
 *
 * Two indexed queries of a few short columns. A sitemap file holds at most
 * 50,000 URLs: each list stops at SITEMAP_MAX_PER_KIND, far above what the
 * site lists (past that, the sitemap would be split into several).
 */
export const SITEMAP_MAX_PER_KIND = 20_000;

const iso = (value: string | Date) => new Date(value).toISOString();

export async function readSitemapEntries(db: Db): Promise<SitemapEntries> {
  const events = await db.query<{ slug: string; updated_at: string | Date }>(
    `select e.slug, e.updated_at
       from public.events e
      where e.status = 'published' and e.ends_at > now()
      order by e.starts_at, e.id
      limit $1`,
    [SITEMAP_MAX_PER_KIND],
  );
  const organisers = await db.query<{ key: string; updated_at: string | Date }>(
    `select coalesce(${organiserSlugOf("o")}, o.id::text) as key, o.updated_at
       from public.organisers o
      where o.status = 'approved'
        and exists (select 1 from public.events e where e.organiser_id = o.id and e.status = 'published')
      order by o.updated_at desc, o.id
      limit $1`,
    [SITEMAP_MAX_PER_KIND],
  );
  return {
    events: events.map((row) => ({ key: row.slug, lastModified: iso(row.updated_at) })),
    organisers: organisers.map((row) => ({ key: row.key, lastModified: iso(row.updated_at) })),
  };
}
