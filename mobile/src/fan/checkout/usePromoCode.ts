import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AccessibilityInfo, type PressableInstance, type TextInputInstance } from "react-native";
import { checkoutErrorCode } from "~/api/checkout";
import { ApiError, type ApiClient } from "~/api/client";
import { lookUpPromoCode } from "~/api/promo-codes";
import { PROMO_TEXT, withPromoPrices, type PromoCodeLookup, type SheltuhEvent, type TicketType } from "~/shared";
import { focusOn } from "~/ui/announce";
import { checkoutPromos, checkoutReleases } from "./checkout-store";

/** What a failed check says: the server's own words when the event itself can't be booked (ended, not on sale). */
export function lookupProblem(err: unknown): string {
  if (!(err instanceof ApiError)) return PROMO_TEXT.failed;
  if (err.status === 400) return PROMO_TEXT.empty;
  if (err.status === 429) return PROMO_TEXT.tooMany;
  if (err.status === 409 && checkoutErrorCode(err) === "promo_code_invalid") return PROMO_TEXT.invalid;
  if (err.status === 404 || err.status === 409) return err.message;
  return PROMO_TEXT.failed;
}

export interface PromoBox {
  /** The code in use and the server's prices for it, or null. */
  promo: PromoCodeLookup | null;
  /** The event's ticket types at the code's prices (the event's own without one). */
  ticketTypes: TicketType[];
  text: string;
  problem: string | null;
  checking: boolean;
  inputRef: RefObject<TextInputInstance | null>;
  removeRef: RefObject<PressableInstance | null>;
  /** What's typed; a check already under way was about the old words, so it's dropped. */
  change: (text: string) => void;
  apply: () => Promise<void>;
  remove: () => void;
  /** Checkout was pressed: true if it must stop, as a code is typed but not applied (said, focused) or being checked. */
  stopsCheckout: () => boolean;
}

/**
 * The Tickets sheet's promo code (App v8 E3; the web's components/checkout/usePromoCode.ts): what's typed, the check
 * with the server, and the code in use, kept with the event's selection (checkout-store). Every price is the server's,
 * and the checkout checks the code again, so nothing here has to be trusted. A checkout of the buyer's own that's still
 * being cancelled holds a use of the code: the check waits for it.
 */
export function usePromoCode(api: ApiClient | null, event: Pick<SheltuhEvent, "id" | "ticketTypes">): PromoBox {
  const [promo, setPromo] = useState<PromoCodeLookup | null>(() => checkoutPromos.get(event.id));
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const removeRef = useRef<PressableInstance>(null);
  const inFlight = useRef<AbortController | null>(null);
  const ticketTypes = useMemo(() => withPromoPrices(event.ticketTypes, promo), [event.ticketTypes, promo]);
  useEffect(() => () => inFlight.current?.abort(), []);

  const say = (words: string) => {
    setProblem(words);
    AccessibilityInfo.announceForAccessibility(words);
  };
  const putInUse = (next: PromoCodeLookup | null) => {
    checkoutPromos.set(event.id, next);
    setPromo(next);
  };
  const drop = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setChecking(false);
  };

  return {
    promo,
    ticketTypes,
    text,
    problem,
    checking,
    inputRef,
    removeRef,
    change(next) {
      drop();
      setText(next);
      setProblem(null);
    },
    async apply() {
      if (inFlight.current || !api) return;
      const typed = text.trim();
      if (!typed) {
        inputRef.current?.focus();
        return say(PROMO_TEXT.empty);
      }
      const check = new AbortController();
      inFlight.current = check;
      setProblem(null);
      setChecking(true);
      try {
        await checkoutReleases.settled(event.id);
        if (check.signal.aborted) return;
        const lookup = await lookUpPromoCode(api, event.id, typed, check.signal);
        if (check.signal.aborted) return;
        setText("");
        putInUse(lookup);
        focusOn(removeRef, () => AccessibilityInfo.announceForAccessibility("Promo code applied."));
      } catch (err) {
        if (!check.signal.aborted) say(lookupProblem(err));
      } finally {
        if (inFlight.current === check) drop();
      }
    },
    remove() {
      putInUse(null);
      setText("");
      setProblem(null);
      AccessibilityInfo.announceForAccessibility("Promo code removed.");
    },
    stopsCheckout() {
      if (inFlight.current) return true;
      if (!text.trim()) return false;
      inputRef.current?.focus();
      say(PROMO_TEXT.notApplied);
      return true;
    },
  };
}
