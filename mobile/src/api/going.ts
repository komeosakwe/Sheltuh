import type { MyExternalGoing, MyGoingStatus, SheltuhEvent } from "~/shared";
import { NotFoundError } from "./events";
import type { ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * The signed-in account's "I'm going" on an event (App v8's Going button), over the API the web uses
 * (lib/api/going.ts), with the account's token:
 * - an event sold elsewhere: the count-only external going (GET, PUT, DELETE /events/{id}/external-going/me). Anyone
 *   signed in with a confirmed email can say they're going, without a ticket.
 * - a Sheltüh-ticketed event: Who's Going (GET, PUT, DELETE /events/{id}/going/me), which only a ticket holder with a
 *   profile can join (`eligible` and `hasProfile`).
 * An id that isn't a uuid never goes into a path: NotFoundError, with no request.
 */
export interface MyGoing {
  going: boolean;
  /** The button can be pressed now: open (external), or going or able to join (Who's Going). */
  canSet: boolean;
  /**
   * Why it can't, for Who's Going: `ticket` (no ticket bought with this account's email, or the email isn't confirmed
   * yet: not `eligible`), `profile` (eligible, but with no Who's Going profile yet). Null when it can, or for an
   * event sold elsewhere.
   */
  blocked: "ticket" | "profile" | null;
}

type GoingEvent = Pick<SheltuhEvent, "id" | "ticketingMode">;

function path(event: GoingEvent): string {
  if (!isUuid(event.id)) throw new NotFoundError();
  return `/events/${event.id}/${event.ticketingMode === "external" ? "external-going" : "going"}/me`;
}

function mine(event: GoingEvent, answer: MyExternalGoing | MyGoingStatus): MyGoing {
  if (event.ticketingMode === "external") {
    const external = answer as MyExternalGoing;
    return { going: external.going === true, canSet: external.open === true, blocked: null };
  }
  const status = answer as MyGoingStatus;
  const canSet = status.going === true || (status.eligible === true && status.hasProfile === true);
  const blocked = canSet ? null : status.eligible === true ? "profile" : "ticket";
  return { going: status.going === true, canSet, blocked };
}

export async function getMyGoing(api: ApiClient, event: GoingEvent, signal?: AbortSignal): Promise<MyGoing> {
  return mine(event, await api.request<MyExternalGoing | MyGoingStatus>(path(event), { signal }));
}

/** Says going (PUT) or not (DELETE). Both are idempotent. */
export async function setMyGoing(api: ApiClient, event: GoingEvent, going: boolean): Promise<MyGoing> {
  return mine(event, await api.request<MyExternalGoing | MyGoingStatus>(path(event), { method: going ? "PUT" : "DELETE" }));
}
