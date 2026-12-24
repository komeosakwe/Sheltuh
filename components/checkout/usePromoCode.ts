"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { checkoutErrorCode } from "@/lib/api/checkout-attempt";
import { ApiError } from "@/lib/api/client";
import { lookUpPromoCode } from "@/lib/api/promo-codes";
import type { PromoCodeLookup } from "@/lib/api/types";
import { promoDiscountCents, promoFreesOnlySome } from "@/lib/promo-basket";
import { peekPendingCheckout, releasePendingCheckout } from "@/lib/seating/pending-checkout";
import type { Quantities } from "@/lib/ticket-limits";
import type { TicketType } from "@/lib/types";

/** What the box says when a code can't be used, or couldn't be checked. */
export const PROMO_TEXT = {
  empty: "Enter a code.",
  invalid: "This code isn’t valid. It may have ended or been used up.",
  tooMany: "Too many tries. Wait a few minutes, then try again.",
  failed: "Couldn’t check the code. Try again.",
  notApplied: "Press Apply to use this code, or clear it.",
  removed: "This code can’t be used any more, so it’s been removed. Check the new total, then try again.",
  freeOnTheirOwn: "This code makes some of these tickets free. Book the free tickets on their own.",
  /** After the server's own words, when the checkout can't take the code just now. */
  goWithout: "Or remove the code to book at full price.",
} as const;

/** "EARLY20 doesn’t cover the tickets you’ve chosen.": the code is fine, but takes nothing off this basket. */
export const promoNotCovered = (code: string) => `${code} doesn’t cover the tickets you’ve chosen.`;

/** What the code in use can't do for this selection, in words; null when nothing's wrong or nothing's chosen. */
export function promoNote(code: string, fullPrice: TicketType[], withPromo: TicketType[], quantities: Quantities): string | null {
  if (!withPromo.some((ticket) => (quantities[ticket.id] ?? 0) > 0)) return null;
  if (promoDiscountCents(fullPrice, withPromo, quantities) <= 0) return promoNotCovered(code);
  return promoFreesOnlySome(fullPrice, withPromo, quantities) ? PROMO_TEXT.freeOnTheirOwn : null;
}

/** What a checkout's refusal says about the code itself (`fieldErrors.promoCode`, or a `promo_code_…` error), if anything. */
export function promoCodeMessage(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  return err.fieldErrors?.promoCode || (checkoutErrorCode(err)?.startsWith("promo_code_") ? err.message : null) || null;
}

export interface PromoProblem {
  text: string;
  /** What's typed is wrong (the field is marked invalid); false for something said about a code that's gone. */
  invalid: boolean;
  /** A new number each time, so the same words again are read out again. */
  n: number;
}

export interface PromoCodeBox {
  text: string;
  problem: PromoProblem | null;
  checking: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  removeRef: RefObject<HTMLButtonElement | null>;
  /** What's typed; a check already under way was about the old words, so it's dropped. */
  change: (text: string) => void;
  /** Checks what's typed: the answer to put in use, or null (the field says why, or it was dropped). */
  apply: () => Promise<PromoCodeLookup | null>;
  /** The code in use was taken off by the buyer: the field is back, empty, with the focus. */
  removed: () => void;
  /** The checkout refused the code in use: as `removed`, and the field says so. */
  refused: () => void;
  /**
   * The checkout can't take the code in use just now (too many unpaid
   * checkouts hold it, say) but it may soon: it stays, with the server's
   * words by it and the focus on Remove, the way to go on without it.
   */
  heldUp: (words: string) => void;
  /** The tickets changed: what `heldUp` said was about the ones before. */
  basketChanged: () => void;
  /**
   * Checkout was pressed: true if it must stop, as a code is typed but not
   * applied (said by the field, which gets the focus), or is still being
   * checked. Otherwise clears what the box last said.
   */
  stopsCheckout: () => boolean;
}

/** What a failed check says: the server's own words when the event itself can't be booked (ended, not on sale). */
export function lookupProblem(err: unknown): string {
  if (!(err instanceof ApiError)) return PROMO_TEXT.failed;
  if (err.status === 400) return PROMO_TEXT.empty;
  if (err.status === 429) return PROMO_TEXT.tooMany;
  if (err.status === 409 && checkoutErrorCode(err) === "promo_code_invalid") return PROMO_TEXT.invalid;
  if (err.status === 404 || err.status === 409) return err.message;
  return PROMO_TEXT.failed;
}

/**
 * The ticket panel's promo code box (components/checkout/PromoCodeField.tsx
 * draws it): what's typed and the check with the server. The panel keeps the
 * code in use, as every price in it follows. The prices are the server's, and
 * the checkout checks the code again, so nothing here has to be trusted.
 *
 * Applying moves focus to Remove, and removing moves it back to the field.
 * Before a check, this tab's own open checkout for the event is released (the
 * buyer came Back from the payment page): it holds a use of the code, which
 * could be its last.
 */
export function usePromoCode(event: { id: string; slug: string }): PromoCodeBox {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<PromoProblem | null>(null);
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  // The check under way: a second press in the same moment starts no other, and typing or leaving drops it.
  const inFlight = useRef<AbortController | null>(null);
  // Where focus goes once the box has been drawn again.
  const pendingFocus = useRef<"input" | "remove" | null>(null);

  useEffect(() => {
    // Kept until it's there: the box can be drawn once more before the panel has put the code in use.
    const target = (pendingFocus.current === "input" ? inputRef : pendingFocus.current === "remove" ? removeRef : null)?.current;
    if (!target) return;
    pendingFocus.current = null;
    target.focus();
  });
  useEffect(() => () => inFlight.current?.abort(), []);

  /** `invalid`: what's typed was refused, so the field is marked and gets the focus. */
  function say(words: string, invalid: boolean) {
    if (invalid) pendingFocus.current = "input";
    setProblem((prev) => ({ text: words, invalid, n: (prev?.n ?? 0) + 1 }));
  }

  function change(next: string) {
    if (inFlight.current) {
      inFlight.current.abort();
      inFlight.current = null;
      setChecking(false);
    }
    setText(next);
    setProblem(null);
  }

  async function apply(): Promise<PromoCodeLookup | null> {
    if (inFlight.current) return null;
    const typed = text.trim();
    if (!typed) {
      say(PROMO_TEXT.empty, true);
      return null;
    }
    const check = new AbortController();
    inFlight.current = check;
    setProblem(null);
    setChecking(true);
    try {
      // If it can't be released, carry on: the check may well pass, and the hold lapses by itself.
      if (peekPendingCheckout()?.slug === event.slug) await releasePendingCheckout();
      if (check.signal.aborted) return null;
      const lookup = await lookUpPromoCode(event.id, typed, check.signal);
      if (check.signal.aborted) return null;
      setText("");
      pendingFocus.current = "remove";
      return lookup;
    } catch (err) {
      if (check.signal.aborted) return null;
      const words = lookupProblem(err);
      // After any failure but a refusal of what's typed, the next step is Apply again: focus stays where it is.
      say(words, words === PROMO_TEXT.invalid || words === PROMO_TEXT.empty);
      return null;
    } finally {
      if (inFlight.current === check) {
        inFlight.current = null;
        setChecking(false);
      }
    }
  }

  function removed() {
    setText("");
    setProblem(null);
    pendingFocus.current = "input";
  }

  function refused() {
    removed();
    say(PROMO_TEXT.removed, false);
  }

  function heldUp(words: string) {
    say(words, false);
    pendingFocus.current = "remove";
  }

  function basketChanged() {
    setProblem(null);
  }

  function stopsCheckout(): boolean {
    if (inFlight.current) {
      inputRef.current?.focus();
      return true;
    }
    if (text.trim()) {
      say(PROMO_TEXT.notApplied, true);
      return true;
    }
    setProblem(null);
    return false;
  }

  return { text, problem, checking, inputRef, removeRef, change, apply, removed, refused, heldUp, basketChanged, stopsCheckout };
}
