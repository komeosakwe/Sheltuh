"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { ticketCardTitleClass } from "@/components/tickets/TicketCalendarCard";
import { Button, ButtonLink } from "@/components/ui/Button";
import { endSentence, validateDisplayName } from "@/lib/display-name";
import { withNext } from "@/lib/safe-next-path";
import ActionErrorNotice from "./ActionErrorNotice";
import AdultCheckbox from "./AdultCheckbox";
import ConsentCopy from "./ConsentCopy";
import DisplayNameField from "./DisplayNameField";
import GoingFaces, { facesSummary } from "./GoingFaces";
import type { BookedGoing as Going } from "./useBookedGoing";
import { useOptInFields } from "./useOptInFields";
import { COUNT_THRESHOLD } from "./WhosGoingProvider";

/** Back here from signing in. The order's id is kept in this tab (rememberReturnOrder), never put in `next`. */
export const RETURN_TO = "/checkout/success?going=1";

interface BookedGoingProps {
  going: Going;
  /** The email the tickets went to: the account that counts, while a ticket is needed. */
  sentTo: string | undefined;
  /** The order's name, to start a first display name from. */
  buyerName: string | undefined;
  /** Keeps the order for the way back from signing in. */
  onSignIn: () => void;
  /**
   * They've just bought, or signed in for this: its place is held while it loads, and someone already on the list is
   * told so. On any other visit to their ticket neither is done: there may be nothing to do here.
   */
  asked: boolean;
  /** Just back from signing in for this: it's scrolled to and focused. */
  landing?: boolean;
  /** It has been gone to: once is enough. */
  onLanded?: () => void;
  /**
   * They signed in for this, with an email that isn't the one the order was bought with: said if that account can't be
   * shown, rather than leaving them with nothing. Never on any other visit.
   */
  wrongAccount?: boolean;
  /** Signs out on this device and goes to sign in, coming back here. */
  onSwitchAccount?: () => void;
}

/**
 * "Let people know you’ll be there" on the ticket page, straight after the ticket (docs/design/whos-going.md §0,
 * "Straight after buying"): one tap with a profile; a name, 18+ and the button without one; sign in, and back here,
 * signed out. Hidden whenever it can't work (useBookedGoing). What adding themselves means is beside the button: in
 * full the first time (no profile yet), after that in short, with the rest under "What people see".
 */
export default function BookedGoing(props: BookedGoingProps) {
  const { going } = props;
  if (going.state.status === "hidden") return null;
  if (going.state.status === "not-eligible") return props.wrongAccount ? <WrongAccount key={going.key} {...props} /> : null;
  // Holds the one-tap state's height, so what's under it doesn't move as the answer arrives, under someone's finger.
  if (going.state.status === "loading") {
    return props.asked ? <div aria-hidden="true" data-booked-going="loading" className={`${boxClass} min-h-73`} /> : null;
  }
  return <Offer key={going.key} {...props} />;
}

// scroll-my: clear of the sticky header when it's scrolled to.
const boxClass = "scroll-my-20 rounded-control border border-surface-border bg-background p-6 print:hidden";

type View = "signed-out" | "form" | "tap" | "listed";

function Offer({ going, sentTo, buyerName, onSignIn, asked, landing = false, onLanded }: BookedGoingProps) {
  const id = useId();
  const { state, error } = going;
  const ready = state.status === "ready" ? state : null;
  const listed = ready?.going ?? false;
  const profile = ready?.profile ?? null;
  const view: View = !ready ? "signed-out" : listed ? "listed" : profile ? "tap" : "form";
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useLanding(sectionRef, landing, onLanded);

  /** Whether the page has been scrolled since the button was pressed: a slow answer mustn't bring it back. */
  const scrolledAway = useRef(false);
  const busy = going.busy !== null;
  useEffect(() => {
    if (!busy) return;
    const pressedAt = window.scrollY;
    scrolledAway.current = false;
    const onScroll = () => {
      scrolledAway.current = Math.abs(window.scrollY - pressedAt) > 8;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [busy]);

  // The control that was pressed goes when the view changes (added, undone, or a profile made or gone): focus moves to
  // the heading, which says where things are now. Not to the next button: Enter held on Undo would press it. Never as
  // it first shows, nor from somewhere else on the page.
  const shownView = useRef(view);
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    if (!sectionRef.current || !mayTakeFocus(sectionRef.current)) return;
    headingRef.current?.focus({ preventScroll: true });
    // The form is far taller than what replaces it.
    if (!scrolledAway.current) sectionRef.current.scrollIntoView({ block: "nearest" });
  }, [view]);

  // Already on the list, and it wasn't done here: nothing to offer.
  if (listed && !asked && !going.added) return null;

  const errorNotice = error && <ActionErrorNotice message={error} returnTo={RETURN_TO} onSignIn={onSignIn} />;
  const youName = listed ? (profile?.displayName ?? "") : undefined;
  const count = state.status === "ready" || state.status === "signed-out" ? state.count : null;
  const counted = count !== null && count >= COUNT_THRESHOLD;
  const others = ready?.others ?? [];

  return (
    <section ref={sectionRef} tabIndex={-1} aria-labelledby={`${id}-title`} data-booked-going={view} className={`${boxClass} flex flex-col gap-3 outline-offset-2`}>
      <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1} className={`${ticketCardTitleClass} focus:outline-none!`}>
        {listed ? "You’re on the list." : "Let people know you’ll be there"}
      </h2>

      {(others.length > 0 || youName !== undefined || counted) && (
        <div className="flex flex-wrap items-center gap-3">
          <GoingFaces attendees={others} youName={youName} getToken={going.getToken} />
          {counted ? <p className="body-s">{count} going</p> : <p className="sr-only">{facesSummary(others, youName)}</p>}
        </div>
      )}

      {view === "signed-out" && (
        <>
          <p className="body-s text-muted">
            Signed-in members can see who’s going.
            {state.status === "signed-out" && state.needsTicket && (
              <>
                {" "}
                Use an account with <span className="wrap-anywhere">{sentTo ?? "the email your ticket went to"}</span>.
              </>
            )}
          </p>
          <ButtonLink variant="solid" size="md" href={withNext("/login", RETURN_TO)} onClick={onSignIn} className="w-full px-2">
            Sign in to show you’re going
          </ButtonLink>
        </>
      )}

      {view === "form" && <NameForm going={going} id={id} buyerName={buyerName} errorNotice={errorNotice} onSignIn={onSignIn} />}

      {view === "tap" && profile && (
        <>
          <p id={`${id}-who`} className="body-s wrap-anywhere text-muted">
            Signed-in members will see <span className="font-semibold text-foreground">{profile.displayName}</span> on the event page. {AFTER}
          </p>
          {errorNotice}
          <Button variant="solid" size="md" busy={going.busy !== null} aria-describedby={`${id}-who`} onClick={() => void going.join()} className="w-full">
            {going.busy === "join" ? "Adding you…" : "Show me as going"}
          </Button>
          <WhatPeopleSee id={id} />
        </>
      )}

      {view === "listed" && (
        <>
          {profile && (
            <p id={`${id}-listed`} className="body-s wrap-anywhere text-muted">
              Signed-in members see you as {endSentence(profile.displayName)}
            </p>
          )}
          {errorNotice}
          <Button variant="outline" size="md" busy={going.busy !== null} aria-describedby={`${id}-title`} onClick={() => void going.leave()} className="self-start">
            {going.busy === "leave" ? "Removing…" : "Undo"}
          </Button>
        </>
      )}

      <p role="status" className="sr-only">
        {going.said}
      </p>
    </section>
  );
}

/** Focus is on nothing, or in here already. */
function mayTakeFocus(section: HTMLElement): boolean {
  const { activeElement } = document;
  return !activeElement || activeElement === document.body || section.contains(activeElement);
}

/** Back from signing in for this: goes to it, once, unless they've gone somewhere else on the page meanwhile. */
function useLanding(ref: RefObject<HTMLElement | null>, landing: boolean, onLanded?: () => void) {
  useEffect(() => {
    if (!landing) return;
    if (ref.current && mayTakeFocus(ref.current)) {
      // The page opens at its top.
      const fits = ref.current.offsetHeight < window.innerHeight - 160;
      if (window.scrollY === 0) ref.current.scrollIntoView({ block: fits ? "center" : "start" });
      ref.current.focus({ preventScroll: true });
    }
    onLanded?.();
  }, [ref, landing, onLanded]);
}

/** Signed in for this with another email than the order's: which one it needs, as the page already shows it. */
function WrongAccount({ sentTo, landing = false, onLanded, onSwitchAccount }: BookedGoingProps) {
  const id = useId();
  const sectionRef = useRef<HTMLElement>(null);
  useLanding(sectionRef, landing, onLanded);
  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-why`}
      data-booked-going="wrong-account"
      className={`${boxClass} flex flex-col gap-3 outline-offset-2`}
    >
      <h2 id={`${id}-title`} className={ticketCardTitleClass}>
        You’re signed in with another email
      </h2>
      <p id={`${id}-why`} className="body-s text-muted">
        Who’s going needs the account with <span className="wrap-anywhere">{sentTo ?? "the email your ticket was sent to"}</span>
        {sentTo ? ", where your ticket was sent." : "."}
      </p>
      <Button variant="solid" size="md" onClick={onSwitchAccount} className="w-full">
        Switch account
      </Button>
    </section>
  );
}

const AFTER = "Others going can ask to message you. Remove it any time.";
/** Where they can always do it: this box is gone from later visits. */
const REMOVE_FROM = "on the event’s page";

/**
 * No profile yet: the name others will see (from the order, to change), the 18+ confirmation, the whole of what
 * adding themselves means (docs/design/whos-going.md §1, principle 3), and the one button.
 */
function NameForm({
  going,
  id,
  buyerName,
  errorNotice,
  onSignIn,
}: Pick<BookedGoingProps, "going" | "buyerName" | "onSignIn"> & { id: string; errorNotice: ReactNode }) {
  // The order's name can be longer than a display name can: then it's left for them to type.
  const start = buyerName && validateDisplayName(buyerName) === null ? buyerName.trim() : "";
  const { name, adult, message, busy: sending, handleSubmit } = useOptInFields(going.createProfileAndJoin, { initialName: start });
  // Also while an earlier showing of this form (before another ticket was looked at) is still being answered.
  const busy = sending || going.busy !== null;
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (busy) event.preventDefault();
    else void handleSubmit(event);
  };
  return (
    <form noValidate aria-labelledby={`${id}-title`} aria-busy={busy} onSubmit={onSubmit} className="flex flex-col gap-3">
      <DisplayNameField id={`${id}-name`} {...name} />
      <AdultCheckbox id={`${id}-adult`} {...adult} />
      <ConsentCopy id={`${id}-consent`} removeFrom={REMOVE_FROM} className="text-sm leading-5 text-muted" />
      {message ? <ActionErrorNotice message={message} returnTo={RETURN_TO} onSignIn={onSignIn} /> : errorNotice}
      <Button type="submit" variant="solid" size="md" busy={busy} aria-describedby={`${id}-consent`} className="w-full">
        {busy ? "Adding you…" : "Show me as going"}
      </Button>
    </form>
  );
}

/** The full consent wording under the one-tap button, closed at first: they read it when they made their profile. */
function WhatPeopleSee({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `${id}-consent` : undefined}
        onClick={() => setOpen(!open)}
        className="-my-2 inline-flex min-h-11 items-center self-start text-sm leading-5 font-medium underline underline-offset-4 hover:no-underline"
      >
        What people see
      </button>
      {open && <ConsentCopy id={`${id}-consent`} removeFrom={REMOVE_FROM} className="text-xs leading-4 text-muted" />}
    </>
  );
}
