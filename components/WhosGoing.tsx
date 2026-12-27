"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import DotsMark from "@/components/brand/DotsMark";
import DemoNotice from "@/components/DemoNotice";
import { AttendeeMessageAction } from "@/components/messages/ComposeRequest";
import { PROFILE_HREF } from "@/components/nav/useNavAccount";
import { Button, ButtonLink } from "@/components/ui/Button";
import GoingFillerTiles from "@/components/ui/GoingTiles";
import { Notice, Panel } from "@/components/ui/Section";
import { ApiError } from "@/lib/api/client";
import { listGoingAttendees, setGoing, unsetGoing } from "@/lib/api/going";
import { track } from "@/lib/analytics";
import { saveMyProfile } from "@/lib/api/profiles";
import type { MyGoingStatus } from "@/lib/api/types";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { endSentence } from "@/lib/display-name";
import { GOING_FILLER, type GoingFillerSource } from "@/lib/going-display";
import { withNext } from "@/lib/safe-next-path";
import ActionErrorNotice from "./whos-going/ActionErrorNotice";
import ConsentCopy from "./whos-going/ConsentCopy";
import HowItWorks from "./whos-going/HowItWorks";
import GoingFaces, { facesShown, facesSummary } from "./whos-going/GoingFaces";
import NameList from "./whos-going/NameList";
import OptInForm, { type OptInResult } from "./whos-going/OptInForm";
import { COUNT_THRESHOLD, splitSelf, useWhosGoing, type GoingData } from "./whos-going/WhosGoingProvider";
import SuspendedNotice from "./whos-going/SuspendedNotice";
import { mutationErrorMessage, pillClass } from "./whos-going/shared";

/** Three rows of two: keeps the opened list short beside the tickets. */
export const FIRST_PAGE_SIZE = 6;
export const MORE_PAGE_SIZE = 12;

const LOAD_ERROR = "Couldn't load who's going.";
const RATE_LIMITED = "Too many requests. Try again in a few minutes.";
/** Beside "I'm going" when no ticket is needed: being on the list isn't a way in. */
const NO_TICKET_LINE = "You can add yourself without a ticket, but you’ll need one to get in.";
const inlineLinkClass = "underline underline-offset-4 hover:decoration-2";
const tallInlineLinkClass = `inline-flex min-h-11 items-center ${inlineLinkClass}`;

type PendingFocus = { kind: "you" } | { kind: "action" } | { kind: "add" } | { kind: "row"; index: number };

function reportHref(eventTitle: string, slug: string) {
  const subject = `Report a Who's Going name: ${eventTitle}`;
  const body = `Event: /events/${slug}\nName you're reporting:\nWhat's wrong with it:\n`;
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function withStatus(data: GoingData, next: MyGoingStatus): GoingData {
  if (data.viewer.kind !== "signed-in") return data;
  const was = data.viewer.me.going;
  // A suspended member is never in the count, whatever their own status says;
  // and a withheld count (under three) isn't known, so it stays withheld
  // until the next load rather than being guessed at.
  const delta =
    data.countHidden || data.viewer.profile?.suspended || next.going === was ? 0 : next.going ? 1 : -1;
  return {
    ...data,
    count: Math.max(0, data.count + delta),
    viewer: { ...data.viewer, me: next, self: next.going ? data.viewer.self : undefined },
  };
}

/** The disclosure's chevron (decorative). It turns over when the list is open. */
function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`size-4 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out ${open ? "rotate-180" : ""}`.trim()}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/**
 * A link to #whos-going (the ticket page's "Add yourself to Who's Going") lands on this section. The event page loads
 * its details after it opens, so the section isn't there when the browser looks for the fragment: once it is, go to it
 * (at once: no glide) and focus it, so keyboard and screen reader users land here too. A ref callback, not an effect:
 * the section appears only once the event has loaded. Defined once, here, so React calls it when the section mounts,
 * not on every render.
 */
function landOnFragment(section: HTMLDivElement | null) {
  if (!section || window.location.hash !== "#whos-going") return;
  section.scrollIntoView({ block: "start" });
  section.focus({ preventScroll: true });
}

/**
 * "Who's going" on the event page (docs/design/mobile-redesign.md §6.4.2): a
 * count for everyone, names for signed-in members, and opting yourself in or
 * out. Data comes from WhosGoingProvider.
 *
 * Collapsed by default: a compact preview (up to five faces, from names this
 * viewer was already sent, and the count when it's three or more), then "See
 * who's going", which opens the full list with its paging. No long lists, and
 * nothing beyond what the data holds: only people who opted in, no
 * "interested" and no mutuals.
 */
export default function WhosGoing({ source }: { /** The event's own photo and host, for the filler squares below lg. */ source?: GoingFillerSource } = {}) {
  const { mode, event, state, retry, update, getToken } = useWhosGoing();
  const [visible, setVisible] = useState(FIRST_PAGE_SIZE);
  const [newFrom, setNewFrom] = useState<number | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState<"join" | "leave" | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [youIsNew, setYouIsNew] = useState(false);
  /** The full list is open ("See who's going"). Closing it keeps what's loaded. */
  const [listOpen, setListOpen] = useState(false);
  /** The attendee whose "Message" form is open (one at a time). */
  const [composeFor, setComposeFor] = useState<string | null>(null);

  const pendingFocus = useRef<PendingFocus | null>(null);
  const youRef = useRef<HTMLLIElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const actionRowRef = useRef<HTMLDivElement>(null);

  // Focus only ever moves in response to something the person did (never on
  // load): set pendingFocus alongside the state change, and it's applied once
  // that render has committed.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target.kind === "you") {
      youRef.current?.focus();
    } else if (target.kind === "row") {
      listRef.current?.querySelector<HTMLElement>(`[data-row-index="${target.index}"]`)?.focus();
    } else if (target.kind === "add") {
      document.getElementById("wg-add")?.focus();
    } else {
      const row = actionRowRef.current;
      (row?.querySelector<HTMLElement>("button:not(:disabled)") ?? row)?.focus();
    }
  });

  if (state.status === "ready" && state.data.closed) return null;

  const data = state.status === "ready" ? state.data : null;
  const others = data?.attendees ?? null;
  const shown = others ? Math.min(visible, others.length) : 0;
  const expanded = listOpen || formOpen || composeFor !== null;

  function joined(displayName: string) {
    track("whos_going_opted_in", { event_slug: event.slug });
    setYouIsNew(true);
    // Their own row confirms it (and takes focus), so the list opens.
    setListOpen(true);
    setAnnouncement(displayName ? `You're now shown as going as ${endSentence(displayName)}` : "You're now shown as going.");
    pendingFocus.current = { kind: "you" };
  }

  async function join() {
    if (!getToken || busy) return;
    setBusy("join");
    setMutationError(null);
    try {
      const next = await setGoing(event.id, getToken);
      update((d) => withStatus(d, next));
      const name = data?.viewer.kind === "signed-in" ? data.viewer.profile?.displayName : undefined;
      if (next.going) joined(name ?? "");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Their profile has gone (deleted in another tab): back to the form.
        update((d) =>
          d.viewer.kind === "signed-in"
            ? { ...d, viewer: { ...d.viewer, profile: null, me: { ...d.viewer.me, hasProfile: false } } }
            : d,
        );
      }
      setMutationError(mutationErrorMessage(err));
      // The button may have been replaced (a 409 swaps in "Add yourself"):
      // keep focus on the action row rather than losing it to the page.
      pendingFocus.current = { kind: "action" };
    } finally {
      setBusy(null);
    }
  }

  async function leave() {
    if (!getToken || busy) return;
    setBusy("leave");
    setMutationError(null);
    try {
      const next = await unsetGoing(event.id, getToken);
      update((d) => withStatus(d, next));
      setYouIsNew(false);
      setAnnouncement("You're no longer shown as going.");
      pendingFocus.current = { kind: "action" };
    } catch (err) {
      setMutationError(mutationErrorMessage(err));
      pendingFocus.current = { kind: "action" };
    } finally {
      setBusy(null);
    }
  }

  async function createProfileAndJoin(displayName: string): Promise<OptInResult> {
    if (!getToken) return { message: mutationErrorMessage(null) };
    setMutationError(null);
    let profile;
    try {
      profile = await saveMyProfile({ displayName, adultConfirmed: true }, getToken);
    } catch (err) {
      if (err instanceof ApiError && (err.fieldErrors?.displayName || err.fieldErrors?.adultConfirmed)) {
        return { fieldErrors: err.fieldErrors };
      }
      return { message: mutationErrorMessage(err) };
    }

    // The profile exists now, so the form gives way to the one-tap state
    // (showing "Adding you…") while the opt-in itself is sent.
    update((d) =>
      d.viewer.kind === "signed-in"
        ? // The names were refused for want of the profile, so that no longer stands (left on, it would read as an email that isn't verified).
          { ...d, viewer: { ...d.viewer, profile, namesDenied: false, me: { ...d.viewer.me, hasProfile: true } } }
        : d,
    );
    setFormOpen(false);
    setBusy("join");
    try {
      const next = await setGoing(event.id, getToken);
      // The names were refused without a profile: they can see them now, their own among them. They're on the list
      // whether or not this answers (a reload asks again).
      const names = others ? null : await listGoingAttendees(event.id, getToken).catch(() => null);
      update((d) => {
        const after = withStatus(d, next);
        if (!names || after.viewer.kind !== "signed-in") return after;
        const { self, others: attendees } = splitSelf(names.items);
        return { ...after, attendees, nextCursor: names.nextCursor, viewer: { ...after.viewer, namesDenied: false, self } };
      });
      if (next.going) joined(profile.displayName);
      if (!others && !names) pendingFocus.current = { kind: "action" };
    } catch (err) {
      setMutationError(mutationErrorMessage(err));
      pendingFocus.current = { kind: "action" };
    } finally {
      setBusy(null);
    }
    return null;
  }

  function openForm() {
    setMutationError(null);
    setFormOpen(true);
  }

  function cancelForm() {
    setFormOpen(false);
    pendingFocus.current = { kind: "add" };
  }

  async function showMore() {
    if (!data || !others || loadingMore) return;
    const from = shown;
    const target = from + MORE_PAGE_SIZE;
    let total = others.length;
    let cursor = data.nextCursor;
    setLoadMoreError(null);

    // Names already loaded are revealed first; the next page is only
    // fetched once they run out.
    if (target > total && cursor && getToken) {
      setLoadingMore(true);
      try {
        const page = await listGoingAttendees(event.id, getToken, cursor);
        const known = new Set(others.map((a) => a.attendeeId));
        const fresh = splitSelf(page.items).others.filter((a) => !known.has(a.attendeeId));
        update((d) => ({ ...d, attendees: [...(d.attendees ?? []), ...fresh], nextCursor: page.nextCursor }));
        total += fresh.length;
        cursor = page.nextCursor;
      } catch (err) {
        setLoadMoreError(
          err instanceof ApiError && err.status === 429 ? RATE_LIMITED : "Couldn’t load more names.",
        );
        return;
      } finally {
        setLoadingMore(false);
      }
    }

    const nextShown = Math.min(target, total);
    const added = nextShown - from;
    const atEnd = nextShown >= total && !cursor;
    setVisible(nextShown);
    setNewFrom(from);
    const addedText = added > 0 ? `${added} more ${added === 1 ? "name" : "names"} shown.` : "";
    setAnnouncement(atEnd ? `${addedText} That's everyone.`.trim() : addedText);
    if (added > 0) pendingFocus.current = { kind: "row", index: from };
  }

  function toggleList() {
    // Rows revealed earlier don't fade in again on re-opening.
    setNewFrom(undefined);
    setListOpen((open) => !open);
  }

  function tryAgain() {
    setAnnouncement("");
    retry();
  }

  const viewerListed =
    data?.viewer.kind === "signed-in" && !data.viewer.profile?.suspended && Boolean(data.viewer.me.going);

  return (
    <div
      ref={landOnFragment}
      id="whos-going"
      tabIndex={-1}
      // A ring when a link lands here (I'm going, a #whos-going link), whatever the pointer did before.
      className="rounded-card focus:outline-2 focus:outline-offset-4 focus:outline-foreground"
      data-wg-expanded={expanded ? "" : undefined}
      aria-busy={state.status === "loading" ? true : undefined}
    >
      <Panel
        title={
          // The two dots, joined once you're on the list yourself (brand-direction-one.md §5).
          <span className="flex items-center gap-2">
            <DotsMark size="xs" joined={viewerListed} className="text-signal" />
            {"Who's going"}
          </span>
        }
        titleId="whos-going-title"
        variant="plain"
      >
        {state.status === "loading" && <p className="min-h-30 text-sm text-muted">Loading who&rsquo;s going…</p>}

        {state.status === "error" && (
          <div className="flex flex-col items-start gap-3">
            <Notice tone="danger">{LOAD_ERROR}</Notice>
            <Button variant="outline" size="md" onClick={tryAgain}>
              Try again
            </Button>
          </div>
        )}

        {data && renderReady(data)}

        {/* The how-to, here where you'd act on it (it left the home's band). */}
        {data && <HowItWorks needsTicket={data.needsTicket} />}

        {/* One polite live region for the panel, always mounted. */}
        <p role="status" className="sr-only">
          {state.status === "error" ? LOAD_ERROR : announcement}
        </p>
      </Panel>
    </div>
  );

  function renderReady(d: GoingData) {
    const viewer = d.viewer;
    const signedIn = viewer.kind === "signed-in" ? viewer : null;
    // A suspended member is hidden from every list and count, so they're
    // never shown as going here either (no "You" row).
    const going = !signedIn?.profile?.suspended && (signedIn?.me.going ?? false);
    const youName = going ? (signedIn?.profile?.displayName ?? signedIn?.self?.displayName ?? "") : undefined;
    const countShown = !d.countHidden && d.count >= COUNT_THRESHOLD;
    const hasMore = others !== null && (shown < others.length || Boolean(d.nextCursor));
    const listShown = others !== null && (others.length > 0 || youName !== undefined);
    const nobody = signedIn !== null && others !== null && others.length === 0 && !going;
    const somethingAbove = countShown || others !== null || Boolean(signedIn?.namesRateLimited);
    // Messaging needs the viewer to be on this list themselves (the API
    // checks it too: 403 otherwise). Suspended members aren't on it.
    const canMessage = mode === "live" && going && getToken !== undefined;
    const returnTo = `/events/${event.slug}#whos-going`;
    const faces = listShown && others ? facesShown(others, youName) : 0;

    return (
      <>
        {(countShown || (listShown && others) || source) && (
          <div className={`flex flex-wrap items-center gap-3 ${countShown || (listShown && others) ? "" : "mb-4 lg:hidden"}`.trim()}>
            <span className={`flex shrink-0 empty:hidden ${faces === 0 ? "lg:hidden" : ""}`.trim()}>
              {listShown && others && (
                <GoingFaces attendees={others} youName={youName} getToken={mode === "live" ? getToken : undefined} />
              )}
              {/* Below lg this is the page's one Who's going row, so it's filled out to three squares as the row by
                  the ticket panel is from lg (WhosGoingCard): the event's own squares, never invented people. */}
              {source && (
                <span data-going-filler="" className="flex lg:hidden">
                  <GoingFillerTiles
                    filler={GOING_FILLER}
                    source={source}
                    from={faces}
                    size="row"
                    ring="ring-2 ring-background"
                    afterYou={youName !== undefined && faces === 1}
                  />
                </span>
              )}
            </span>
            {/* The faces are hidden from screen readers; with no count beside them, say who they are. */}
            {listShown && others && !countShown && <p className="sr-only">{facesSummary(others, youName)}</p>}
            {countShown && (
              <p className="flex items-baseline gap-2">
                <span className="font-heading text-2xl leading-none font-bold tabular-nums">{d.count}</span>{" "}
                <span className="text-sm text-muted">going</span>
              </p>
            )}
          </div>
        )}

        {listShown && (
          <Button
            variant="outline"
            size="md"
            aria-expanded={listOpen}
            aria-controls={listOpen ? "wg-list" : undefined}
            onClick={toggleList}
            className={`w-full gap-2 sm:w-auto ${countShown || others ? "mt-4" : ""}`.trim()}
          >
            See who&rsquo;s going
            <ChevronIcon open={listOpen} />
          </Button>
        )}

        {listOpen && listShown && others && (
          <div id="wg-list" className="mt-4">
            <NameList
              attendees={others.slice(0, shown)}
              youName={youName}
              youIsNew={youIsNew}
              youRef={youRef}
              newFrom={newFrom}
              listRef={listRef}
              getToken={mode === "live" ? getToken : undefined}
              renderAction={
                canMessage
                  ? (attendee) => (
                      <AttendeeMessageAction
                        attendee={attendee}
                        returnTo={returnTo}
                        open={composeFor === attendee.attendeeId}
                        onOpenChange={(open) => setComposeFor(open ? attendee.attendeeId : null)}
                      />
                    )
                  : undefined
              }
            />
            {hasMore && (
              <div className="mt-4 flex flex-col items-start gap-3">
                {loadMoreError && <Notice tone="danger">{loadMoreError}</Notice>}
                <Button variant="outline" busy={loadingMore} onClick={showMore} className="min-h-11 w-full sm:w-auto">
                  {loadingMore ? "Loading…" : "Show more"}
                </Button>
              </div>
            )}
          </div>
        )}

        {nobody && <p className="text-sm text-muted">No one yet.</p>}

        {signedIn?.namesRateLimited && (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm">{RATE_LIMITED}</p>
            <Button variant="outline" size="md" onClick={tryAgain}>
              Try again
            </Button>
          </div>
        )}

        <div
          ref={actionRowRef}
          tabIndex={-1}
          className={`flex flex-col items-start gap-3 outline-offset-2 ${
            somethingAbove ? "mt-5 border-t border-surface-border pt-4" : ""
          }`.trim()}
        >
          {mode === "demo" ? renderDemoActions() : signedIn ? renderMemberActions(d, signedIn) : renderSignedOutActions(d)}
        </div>
      </>
    );
  }

  function renderDemoActions() {
    return (
      <>
        {/* The shared disabled style (§6.1). */}
        <Button size="md" disabled className="w-full sm:w-auto">
          I&rsquo;m going
        </Button>
        <DemoNotice>Sample names.</DemoNotice>
      </>
    );
  }

  function renderSignedOutActions(d: GoingData) {
    // Back to this section, where the same button then does it.
    const signIn = withNext("/login", `/events/${event.slug}#whos-going`);
    // Without a ticket most people couldn't add themselves yet, so it offers the names only.
    if (d.needsTicket) {
      return (
        <ButtonLink variant="outline" size="md" href={signIn} className={pillClass}>
          Sign in to see who&rsquo;s going
        </ButtonLink>
      );
    }
    return (
      <>
        <ButtonLink variant="outline" size="md" href={signIn} aria-describedby="wg-sign-in" className={pillClass}>
          I&rsquo;m going
        </ButtonLink>
        <p id="wg-sign-in" className="text-sm text-muted">
          Sign in to add yourself and see who&rsquo;s going. {NO_TICKET_LINE}
        </p>
      </>
    );
  }

  function renderMemberActions(d: GoingData, viewer: Extract<GoingData["viewer"], { kind: "signed-in" }>) {
    const { me, profile } = viewer;
    const errorNotice = mutationError && (
      <ActionErrorNotice message={mutationError} returnTo={`/events/${event.slug}#whos-going`} />
    );
    const report = d.attendees && d.attendees.length > 0 && (
      <p className="text-xs text-muted">
        <a href={reportHref(event.title, event.slug)} className={tallInlineLinkClass}>
          Report a name (by email)
        </a>
      </p>
    );

    // Checked before `me.going`: a suspended member isn't shown, so they
    // don't get "You" or "Stop showing me".
    if (profile?.suspended) {
      return (
        <>
          <p className="text-sm">
            <SuspendedNotice />
          </p>
          {report}
        </>
      );
    }

    if (me.going) {
      return (
        <>
          {errorNotice}
          <Button variant="outline" size="md" busy={busy !== null} onClick={leave} className={pillClass}>
            {busy === "leave" ? "Removing…" : "Stop showing me"}
          </Button>
          <p className="flex flex-wrap gap-x-4 text-xs text-muted">
            <Link href={PROFILE_HREF} className={tallInlineLinkClass}>
              Edit name
            </Link>
            <Link href="/messages" className={tallInlineLinkClass}>
              Your messages
            </Link>
          </p>
          {report}
        </>
      );
    }

    // The email isn't verified: said by the API, or by the names being refused (403) to someone with a profile.
    // Refused without one, it's the missing profile, handled with the states below.
    if (me.needs === "verified-email" || (viewer.namesDenied && profile)) {
      return <p className="text-sm">Verify your email to add yourself and see who&rsquo;s going.</p>;
    }
    const namesNeedProfile = viewer.namesDenied && !profile;
    const noTicketLine = !d.needsTicket && <p className="text-sm text-muted">{NO_TICKET_LINE}</p>;

    if (me.eligible && me.hasProfile && profile) {
      return (
        <>
          <p className="text-sm">
            Show up as {endSentence(profile.displayName)}{" "}
            <Link href={PROFILE_HREF} className={inlineLinkClass}>
              Edit name
            </Link>
          </p>
          {errorNotice}
          <Button variant="outline" size="md" busy={busy !== null} onClick={join} className={pillClass} data-opt-in="">
            {busy === "join" ? "Adding you…" : "I’m going"}
          </Button>
          {noTicketLine}
          <ConsentCopy className="text-xs leading-4 text-muted" />
          {report}
        </>
      );
    }

    if (me.eligible) {
      return (
        <>
          {namesNeedProfile && <p className="text-sm">Add yourself to see who else is going.</p>}
          {errorNotice}
          {formOpen ? (
            <div className="w-full">
              <OptInForm
                onSubmit={createProfileAndJoin}
                onCancel={cancelForm}
                returnTo={`/events/${event.slug}#whos-going`}
                startName={me.ticketName}
              />
            </div>
          ) : (
            <Button id="wg-add" variant="outline" size="md" onClick={openForm} className={pillClass} data-opt-in="">
              I&rsquo;m going
            </Button>
          )}
          {!formOpen && noTicketLine}
          {report}
        </>
      );
    }

    // Nothing they can put right. With no profile, they're suspended (with one, that's said above); with one, the
    // event closed after the page loaded (it ended, or was unpublished or switched off).
    if (me.needs !== "ticket") {
      return (
        <>
          <p className="text-sm">
            {profile ? "You can’t add yourself right now." : "Your profile can’t be shown on events right now."}
          </p>
          {report}
        </>
      );
    }

    return (
      <>
        <p className="text-sm">
          <a href="#tickets" className={tallInlineLinkClass}>
            Get a ticket
          </a>{" "}
          to add yourself.
        </p>
        {viewer.email && (
          <p className="text-xs text-muted">Tickets count when they&rsquo;re booked with {viewer.email}.</p>
        )}
        {namesNeedProfile && (
          <p className="text-sm">
            Names are for members with a profile.{" "}
            <Link href={PROFILE_HREF} className={tallInlineLinkClass}>
              Set up your profile
            </Link>
          </p>
        )}
        {report}
      </>
    );
  }
}
