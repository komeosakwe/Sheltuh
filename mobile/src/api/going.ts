import type { MyExternalGoing, MyGoingStatus, SheltuhEvent } from "~/shared";
import { NotFoundError } from "./events";
import { RequestAbortedError, type ApiClient } from "./client";
import { isUuid } from "./ids";
import { ownGoing } from "./own-going";
import { createMyProfile } from "./profile";

/**
 * GET, PUT, DELETE /events/{id}/interested/me: a ticketless "I'm going" on a Sheltüh-ticketed event, counted in the
 * going summary's `interestedCount` only (never on the Who's Going list). The web's lib/api/types.ts MyEventInterest
 * (server branch claude/interested-going), kept here until that type reaches the shared modules.
 */
export interface MyEventInterest {
  /** The account tapped "I'm going". Always false once the event is closed. */
  interested: boolean;
  /** The event sells tickets on Sheltüh and hasn't ended: PUT works (it needs a verified email). */
  open: boolean;
}

/** Which of the API's three goings a press changes. */
export type GoingVia = "external" | "whos" | "interest";

/**
 * The signed-in account's "I'm going" on an event (App v8's Going button), over the API the web uses
 * (lib/api/going.ts), with the account's token:
 * - an event sold elsewhere: the count-only external going (/events/{id}/external-going/me). Anyone signed in with a
 *   confirmed email can say they're going, without a ticket.
 * - a Sheltüh-ticketed event: a ticket holder with a Who's Going profile uses Who's Going (/events/{id}/going/me);
 *   anyone else says "I'm going" without a ticket (/events/{id}/interested/me), a count with no names.
 * An id that isn't a uuid never goes into a path: NotFoundError, with no request.
 */
export interface MyGoing {
  going: boolean;
  /** The button can be pressed now. */
  canSet: boolean;
  /** What a press changes. */
  via: GoingVia;
  /**
   * Why Who's Going can't be joined, on a Sheltüh-ticketed event: `ticket` (no ticket bought with this account's
   * email, or the email isn't confirmed yet: not `eligible`), `profile` (a ticket, but no Who's Going profile yet).
   * Null when Who's Going is the one in use, or for an event sold elsewhere. With `canSet` the button still works:
   * it's the ticketless "I'm going".
   */
  blocked: "ticket" | "profile" | null;
  /** The name on their ticket, to start a first display name from (only with `blocked: "profile"`). */
  ticketName?: string;
}

type GoingEvent = Pick<SheltuhEvent, "id" | "ticketingMode">;

function checkedId(event: GoingEvent): string {
  if (!isUuid(event.id)) throw new NotFoundError();
  return event.id;
}

const whosPath = (id: string) => `/events/${id}/going/me`;
const interestPath = (id: string) => `/events/${id}/interested/me`;
const externalPath = (id: string) => `/events/${id}/external-going/me`;

function externalMine(answer: MyExternalGoing): MyGoing {
  return { going: answer.going === true, canSet: answer.open === true, via: "external", blocked: null };
}

/**
 * A Sheltüh-ticketed event's going, from Who's Going and the ticketless interest (null: not read, so not offered).
 * Who's Going comes first for a ticket holder with a profile (going there, or able to join); otherwise the interest.
 */
export function sheltuhMine(status: MyGoingStatus, interest: MyEventInterest | null): MyGoing {
  if (status.going === true) return { going: true, canSet: true, via: "whos", blocked: null };
  if (status.eligible === true && status.hasProfile === true) return { going: false, canSet: true, via: "whos", blocked: null };
  const blocked = status.eligible === true ? "profile" : "ticket";
  const name = blocked === "profile" && typeof status.ticketName === "string" ? { ticketName: status.ticketName } : {};
  if (interest?.interested === true) return { going: true, canSet: true, via: "interest", blocked, ...name };
  if (interest?.open === true) return { going: false, canSet: true, via: "interest", blocked, ...name };
  return { going: false, canSet: false, via: "whos", blocked, ...name };
}

/** The interest, or null when it can't be read (an older server without the route, or any failure but a cancel). */
async function readInterest(api: ApiClient, id: string, signal?: AbortSignal): Promise<MyEventInterest | null> {
  try {
    return await api.request<MyEventInterest>(interestPath(id), { signal });
  } catch (error) {
    if (error instanceof RequestAbortedError) throw error;
    return null;
  }
}

export async function getMyGoing(api: ApiClient, event: GoingEvent, signal?: AbortSignal): Promise<MyGoing> {
  const id = checkedId(event);
  if (event.ticketingMode === "external") return externalMine(await api.request<MyExternalGoing>(externalPath(id), { signal }));
  const [status, interest] = await Promise.all([api.request<MyGoingStatus>(whosPath(id), { signal }), readInterest(api, id, signal)]);
  return sheltuhMine(status, interest);
}

/**
 * Says going (PUT) or not (DELETE), through `via`: an event sold elsewhere is always its external going, whatever
 * `via` says, and a Sheltüh-ticketed one is never (`external` there is the interest). All idempotent. A
 * Sheltüh-ticketed event's answer is read with the other going's own state, so the result is the whole picture. Only
 * the change itself can fail: when the read after it does, the answer is what was saved, with what was `known` before
 * about Who's Going.
 */
export async function setMyGoing(api: ApiClient, event: GoingEvent, going: boolean, via: GoingVia, known?: MyGoing | null): Promise<MyGoing> {
  const id = checkedId(event);
  const method = going ? "PUT" : "DELETE";
  if (event.ticketingMode === "external") return externalMine(await ownGoing.change(id, () => api.request<MyExternalGoing>(externalPath(id), { method })));
  if (via === "whos") {
    const status = await ownGoing.change(id, () => api.request<MyGoingStatus>(whosPath(id), { method }));
    return sheltuhMine(status, await readInterest(api, id));
  }
  const interest = await ownGoing.change(id, () => api.request<MyEventInterest>(interestPath(id), { method }));
  let status: MyGoingStatus;
  try {
    status = await api.request<MyGoingStatus>(whosPath(id));
  } catch {
    const name = known?.ticketName !== undefined ? { ticketName: known.ticketName } : {};
    return { going: interest.interested === true, canSet: interest.open === true, via: "interest", blocked: known?.blocked ?? null, ...name };
  }
  return sheltuhMine(status, interest);
}

/** The account's Who's Going status on a Sheltüh-ticketed event (GET /events/{id}/going/me), as the API sends it. */
export async function getWhosGoingStatus(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<MyGoingStatus> {
  if (!isUuid(eventId)) throw new NotFoundError();
  return api.request<MyGoingStatus>(whosPath(eventId), { signal });
}

/**
 * Joins Who's Going (PUT /events/{id}/going/me): checkout's "Show me as going", once the tickets are issued. ApiError
 * 409 when the account has no Who's Going profile (private.set_going's `no_profile`), 403 for a suspended profile, no
 * ticket held under the verified email, or an unverified email, 404 when Who's Going isn't open for the event.
 */
export async function joinWhosGoing(api: ApiClient, eventId: string): Promise<MyGoingStatus> {
  if (!isUuid(eventId)) throw new NotFoundError();
  return ownGoing.change(eventId, () => api.request<MyGoingStatus>(whosPath(eventId), { method: "PUT" }));
}

/**
 * "Add yourself" (the web's BookedGoing and OptInForm): makes the account's Who's Going profile with `displayName`,
 * then joins this event's list. Only on the person's own press, with their own 18+ tick. Pressed again after the join
 * alone failed, the profile is saved again under the same name, so nothing is doubled.
 */
export async function addYourselfToWhosGoing(api: ApiClient, eventId: string, displayName: string): Promise<MyGoing> {
  if (!isUuid(eventId)) throw new NotFoundError();
  await createMyProfile(api, displayName);
  const status = await joinWhosGoing(api, eventId);
  return sheltuhMine(status, await readInterest(api, eventId));
}
