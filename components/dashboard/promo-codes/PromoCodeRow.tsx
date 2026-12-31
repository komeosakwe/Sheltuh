"use client";

import { useEffect, useId, useRef, useState } from "react";
import DashMenu from "@/components/dashboard/ui/DashMenu";
import { MoreIcon } from "@/components/dashboard/ui/icons";
import ProgressBar from "@/components/dashboard/ui/ProgressBar";
import Toggle from "@/components/dashboard/ui/Toggle";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { formatCount } from "@/lib/analytics-format";
import type { GetToken } from "@/lib/api/client";
import { deletePromoCode, updatePromoCode } from "@/lib/api/promo-codes";
import type { PromoCode } from "@/lib/api/types";
import PromoCodeEditForm from "./PromoCodeEditForm";
import {
  OPEN_CHECKOUTS,
  PROMO_STATUS_TEXT,
  promoDiscountText,
  promoEndsText,
  promoResultsText,
  promoTicketsText,
  todayIn,
  type PromoTicket,
} from "./promo-code-draft";
import { isUsedRefusal, promoErrorText } from "./promo-code-errors";

const COPIED_MS = 2000;

/** What a row has open under it. */
export type PromoRowOpen = "edit" | "delete";

/** On or off is the host's to choose; a code that has ended or is used up isn't running whichever it's set to. */
const hasSwitch = (code: PromoCode) => code.status === "active" || code.status === "off";

const usedText = (code: PromoCode) =>
  `This code has been used at checkout, so it can’t be deleted.${code.status === "active" ? " Turn it off instead." : ""}`;

/** What turning it on or off did. A code turned on can still have ended or been used up. */
function toggledText(next: PromoCode, turnedOn: boolean): { said: string; shown: string | null } {
  if (!turnedOn) return { said: `${next.code} is turned off. ${OPEN_CHECKOUTS}`, shown: OPEN_CHECKOUTS };
  if (next.status === "ended") return { said: `${next.code} is on, but its last day is over.`, shown: "It’s on, but its last day is over." };
  if (next.status === "used_up") return { said: `${next.code} is on, but it’s used up.`, shown: "It’s on, but it’s used up." };
  return { said: `${next.code} is turned on.`, shown: null };
}

/**
 * One promo code: its name and what it takes off, then its tickets, how it's
 * doing, and its limit and last day if it has them. On the right, a switch
 * (or, when it can't run, why) and a More menu: change its limit or last day,
 * copy it, or delete it if nobody has used it. One request at a time.
 */
export default function PromoCodeRow({
  eventId,
  code,
  tickets,
  timeZone,
  getToken,
  headingLevel: Heading,
  open,
  onOpen,
  onChanged,
  onDeleted,
  announce,
}: {
  eventId: string;
  code: PromoCode;
  tickets: PromoTicket[];
  timeZone: string;
  getToken: GetToken;
  headingLevel: "h3" | "h4";
  /** The panel keeps this: one row is open at a time. */
  open: PromoRowOpen | null;
  onOpen: (open: PromoRowOpen | null) => void;
  onChanged: (code: PromoCode) => void;
  onDeleted: (code: PromoCode) => void;
  /** Says it in the panel's status. */
  announce: (text: string) => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState<"toggle" | "delete" | null>(null);
  const [failure, setFailure] = useState<{ text: string; n: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sending = useRef(false);
  const rowRef = useRef<HTMLLIElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  /**
   * Where focus goes once a change is on screen. It's state, set with the change, so only the render that
   * shows it acts on it: a flag in a ref could be used up by an earlier render's effect still waiting to run
   * (Delete pressed just as "Copied" went, on a slow device), and focus would miss Cancel.
   */
  const [focusTo, setFocusTo] = useState<{ target: "more" | "cancel" } | null>(null);

  useEffect(() => {
    if (!focusTo) return;
    if (focusTo.target === "cancel") cancelRef.current?.focus();
    else rowRef.current?.querySelector<HTMLElement>("[data-dash-menu] > button")?.focus();
  }, [focusTo]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function fail(text: string) {
    setFailure((prev) => ({ text, n: (prev?.n ?? 0) + 1 }));
  }

  function clearMessages() {
    setFailure(null);
    setNote(null);
  }

  async function toggle(turnOn: boolean) {
    if (sending.current) return;
    sending.current = true;
    clearMessages();
    setBusy("toggle");
    try {
      const next = await updatePromoCode(eventId, code.promoCodeId, { active: turnOn }, getToken);
      const { said, shown } = toggledText(next, turnOn);
      // The switch goes with its focus when the code turns out to have ended: the menu beside it takes over.
      if (!hasSwitch(next) && rowRef.current?.contains(document.activeElement)) setFocusTo({ target: "more" });
      onChanged(next);
      setNote(shown);
      announce(said);
    } catch (err) {
      fail(promoErrorText(err, "Couldn’t change it. Try again."));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  async function copy() {
    clearMessages();
    try {
      await navigator.clipboard.writeText(code.code);
      setCopied(true);
      announce(`${code.code} copied.`);
    } catch {
      fail("Couldn’t copy. Select the code above and copy it yourself.");
    }
  }

  function askDelete() {
    clearMessages();
    // Orders have used it: the API would refuse, so there's nothing to confirm.
    if (code.orders > 0 || code.uses > 0) {
      onOpen(null);
      fail(usedText(code));
      return;
    }
    onOpen("delete");
    setFocusTo({ target: "cancel" });
  }

  async function confirmDelete() {
    if (sending.current) return;
    sending.current = true;
    clearMessages();
    setBusy("delete");
    try {
      await deletePromoCode(eventId, code.promoCodeId, getToken);
      onDeleted(code);
    } catch (err) {
      if (isUsedRefusal(err)) {
        onOpen(null);
        setFocusTo({ target: "more" });
        fail(usedText(code));
      } else fail(promoErrorText(err, "Couldn’t delete it. Try again."));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  function close() {
    clearMessages();
    onOpen(null);
    setFocusTo({ target: "more" });
  }

  return (
    <li ref={rowRef} data-promo-code-row={code.code} className="flex flex-col gap-0.5 py-3">
      {/* Very large text on a phone: the switch and menu go under the code. */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2.5">
        <div className="flex min-w-0 grow basis-32 flex-wrap items-baseline gap-x-3">
          <Heading className="min-w-0 font-mono text-base leading-6 font-normal wrap-anywhere">{code.code}</Heading>
          <p className="text-lg leading-6 font-semibold tabular-nums">{promoDiscountText(code)}</p>
          {/* Said by the panel's status as it happens. */}
          {copied && (
            <p aria-hidden="true" className="text-sm text-muted">
              Copied
            </p>
          )}
        </div>
        {/* 44px targets on a 24px line. */}
        <div className="-my-2.5 ml-auto flex h-11 shrink-0 items-center gap-2">
          {hasSwitch(code) ? (
            <>
              <span aria-hidden="true" className="text-sm text-muted">
                {PROMO_STATUS_TEXT[code.status]}
              </span>
              <Toggle
                checked={code.status === "active"}
                onCheckedChange={(on) => void toggle(on)}
                aria-label={`Promo code ${code.code}`}
                aria-busy={busy === "toggle" ? true : undefined}
                className="aria-busy:opacity-60"
              />
            </>
          ) : (
            <p className="text-sm text-muted">
              <span className="sr-only">Status: </span>
              {PROMO_STATUS_TEXT[code.status]}
            </p>
          )}
          <DashMenu
            label={<MoreIcon />}
            triggerLabel={`More for ${code.code}`}
            triggerClassName="inline-flex size-11 items-center justify-center rounded-control text-foreground hover:bg-surface aria-expanded:bg-surface"
            className="-mr-2.5"
            look="list"
            items={[
              {
                key: "edit",
                label: "Edit",
                onSelect: () => {
                  clearMessages();
                  onOpen("edit");
                },
              },
              { key: "copy", label: "Copy code", onSelect: () => void copy() },
              { key: "delete", label: "Delete", tone: "danger", dividerBefore: true, onSelect: askDelete },
            ]}
          />
        </div>
      </div>

      <p className="body-s text-muted wrap-anywhere">{promoTicketsText(code, tickets)}</p>
      <p className="body-s text-foreground tabular-nums">{promoResultsText(code)}</p>
      {(code.maxUses !== null || code.endsOn !== null) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 font-mono text-xs leading-4 text-muted">
          {code.maxUses !== null && (
            <div className="flex items-center gap-2">
              <ProgressBar value={code.uses} max={code.maxUses} track="bg-surface-border" className="h-1! w-20!" />
              <p>
                {formatCount(code.uses)} of {formatCount(code.maxUses)} used
              </p>
            </div>
          )}
          {code.endsOn !== null && <p>{promoEndsText(code.endsOn, todayIn(timeZone))}</p>}
        </div>
      )}

      {open === "edit" && (
        <div className="mt-3">
          <PromoCodeEditForm
            eventId={eventId}
            code={code}
            timeZone={timeZone}
            getToken={getToken}
            onSaved={(next) => {
              close();
              setNote(OPEN_CHECKOUTS);
              announce(`${code.code} saved. ${OPEN_CHECKOUTS}`);
              onChanged(next);
            }}
            onCancel={close}
          />
        </div>
      )}

      {open === "delete" && (
        <div role="group" aria-labelledby={`${id}-confirm`} className="mt-3 border-l-2 border-danger py-1 pl-4">
          <p id={`${id}-confirm`} className="text-sm font-semibold wrap-anywhere">
            Delete {code.code}?
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="danger" size="sm" className="min-h-11" busy={busy === "delete"} onClick={() => void confirmDelete()}>
              {busy === "delete" ? "Deleting…" : "Yes, delete"}
            </Button>
            <Button ref={cancelRef} variant="outline" size="sm" className="min-h-11" onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {failure && (
        <div className="mt-2">
          <Notice key={failure.n} tone="danger" role="alert">
            {failure.text}
          </Notice>
        </div>
      )}
      {/* Said by the panel's status as it happens. */}
      {note && <p className="body-s mt-1 text-muted">{note}</p>}
    </li>
  );
}
