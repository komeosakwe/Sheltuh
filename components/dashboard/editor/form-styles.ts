/**
 * The New event steps' form styles, as the FINAL frames draw them (807:11955 to 807:12351, 807:12529): a field's
 * label in Body/S Strong (Instrument Sans 14/1.3, 500, −0.75%), its input 1px black, radius 8, 16 by 8 inside with
 * Body/M (16/1.3) text, an error's input 2px Signal Orange, and hints in Body/S in text/secondary. The rows keep
 * a 44px touch target. Used by the editor's fields (and the venue, photo, clip, ticket and refund fields in it).
 */
export const FORM_LABEL = "text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground";

export const FORM_INPUT =
  "w-full min-h-11 rounded-control border border-foreground bg-background px-4 py-2 text-base leading-[1.3] tracking-[-0.0075em] text-foreground placeholder:text-disabled focus-visible:outline-offset-0 aria-invalid:border-2 aria-invalid:border-signal";

export const FORM_HINT = "text-sm leading-[1.3] tracking-[-0.0075em] text-muted";

/** A card's title (Heading/H4: Instrument Sans Bold 20/1.2, −0.75%). */
export const CARD_TITLE = "text-xl leading-[1.2] font-bold tracking-[-0.0075em] text-foreground";
