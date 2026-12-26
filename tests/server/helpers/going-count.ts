import type { TestApi } from "./api";
import { publishedEvent } from "./fixtures";
import { member } from "./members";

/** `n` members with a profile opted in to `eventId` (inserted directly: going.test.ts covers opting in). */
export async function going(api: TestApi, eventId: string, n: number) {
  const members: Awaited<ReturnType<typeof member>>[] = [];
  for (let i = 0; i < n; i++) {
    const m = await member(api);
    await api.db.query(`insert into public.event_attendees (event_id, user_id) values ($1, $2)`, [eventId, m.userId]);
    members.push(m);
  }
  return members;
}

/** `n` members who tapped "I'm going" on an external event (inserted directly: external-going.test.ts covers tapping). */
export async function tapped(api: TestApi, eventId: string, n: number) {
  for (let i = 0; i < n; i++) {
    const user = await api.signUp();
    await api.db.query(`insert into private.external_event_going (event_id, user_id) values ($1, $2)`, [eventId, user.userId]);
  }
}

/**
 * One organiser's events, one per rule of `goingCount`: "Few" (2 opted in), "Open" (4), "Off" (4, then the host turned
 * the list off), "External" (3 taps, and 4 rows of a list it can't have) and "Ended" (4).
 */
export async function setUpGoing(api: TestApi, organiser: Parameters<typeof publishedEvent>[1], admin: Parameters<typeof publishedEvent>[2]) {
  const make = (title: string) => publishedEvent(api, organiser, admin, { title });
  const few = await make("Few");
  await going(api, few.eventId, 2);
  const open = await make("Open");
  await going(api, open.eventId, 4);
  const off = await make("Off");
  await going(api, off.eventId, 4);
  await api.db.query(`update public.events set whos_going_enabled = false where id = $1`, [off.eventId]);
  const external = await publishedEvent(api, organiser, admin, {
    title: "External",
    ticketingMode: "external",
    externalTicketUrl: "https://events.humanitix.com/neon-static",
    ticketTypes: [],
  });
  await tapped(api, external.eventId, 3);
  await going(api, external.eventId, 4);
  const ended = await make("Ended");
  await going(api, ended.eventId, 4);
  await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' where id = $1`, [
    ended.eventId,
  ]);
  return { few, open, off, external, ended };
}

/** Each item's `goingCount` by title: undefined when the field is absent, and fails when it's there without a number. */
export function goingItems(items: { title: string; goingCount?: number }[]): Record<string, number | undefined> {
  return Object.fromEntries(
    items.map((item) => {
      if ("goingCount" in item && typeof item.goingCount !== "number") throw new Error(`${item.title} has an empty goingCount`);
      return [item.title, item.goingCount];
    }),
  );
}
