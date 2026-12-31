"use client";

import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/Button";
import { CheckIcon } from "./icons";
import type { PromoCodeBox } from "./usePromoCode";

/**
 * The ticket panel's promo code box, between the tickets and the order
 * summary: the field with Apply beside it (a small form of its own, so Enter
 * applies), then, once a code is in use, "EARLY20 applied" with Remove in its
 * place (and why, if the checkout can't take the code just now). Its errors describe the field and are alerts; that a code was applied
 * or removed is said by the panel's own status, with the new total.
 *
 * `note`: what the code in use can't do for the tickets chosen (promoNote), or
 * null. `busy`: a checkout is on its way, so the code can't change.
 */
export default function PromoCodeField({
  applied,
  box,
  note,
  busy,
  onApply,
  onRemove,
}: {
  /** The code in use, as the server writes it; null for none. */
  applied: string | null;
  box: PromoCodeBox;
  note: string | null;
  busy: boolean;
  onApply: () => void;
  onRemove: () => void;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const problemId = `${id}-problem`;
  const noteId = `${id}-note`;
  const { text, problem, checking, change, inputRef, removeRef } = box;
  const problemRef = useRef<HTMLParagraphElement>(null);

  // On a phone Checkout is the sticky bar's, so what's wrong here can be out of sight.
  useEffect(() => {
    if (problem) problemRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [problem]);

  if (applied !== null) {
    return (
      <div role="group" aria-labelledby={labelId} data-promo-code="applied" className="flex flex-col gap-1">
        <p id={labelId} className="text-sm font-semibold">
          Promo code
        </p>
        <div className="flex min-h-12 items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-2 text-base text-foreground">
            <CheckIcon />
            {/* The code is a machine code (Plex Mono tells 0 from O); a long one wraps rather than overflow. */}
            <span className="min-w-0 wrap-anywhere">
              <span className="font-mono">{applied}</span> applied
            </span>
          </p>
          <button
            ref={removeRef}
            type="button"
            onClick={onRemove}
            aria-disabled={busy ? true : undefined}
            // The visible word starts the name (WCAG 2.5.3).
            aria-label={`Remove promo code ${applied}`}
            aria-describedby={problem ? problemId : note ? noteId : undefined}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-end text-sm font-semibold text-foreground underline underline-offset-4 aria-disabled:cursor-not-allowed aria-disabled:text-muted"
          >
            Remove
          </button>
        </div>
        {/* What the checkout said about the code comes before what's worked out here. */}
        {problem && (
          <p key={problem.n} ref={problemRef} id={problemId} role="alert" className="text-sm text-danger wrap-anywhere">
            {problem.text}
          </p>
        )}
        {!problem && note && (
          <p id={noteId} className="text-sm text-foreground wrap-anywhere">
            {note}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      noValidate
      data-promo-code="entry"
      onSubmit={(event) => {
        event.preventDefault();
        onApply();
      }}
      className="flex flex-col gap-1"
    >
      <label id={labelId} htmlFor={id} className="text-sm font-semibold">
        Promo code
      </label>
      {/* Side by side; with much larger text on a narrow phone, Apply goes under the field. */}
      <div className="flex flex-wrap items-stretch gap-2">
        <input
          ref={inputRef}
          id={id}
          type="text"
          name="promo-code"
          value={text}
          onChange={(event) => change(event.target.value)}
          placeholder="Enter code"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          // Longer than any code, so a pasted one is refused as it is rather than cut into another.
          maxLength={100}
          enterKeyHint="go"
          aria-invalid={problem?.invalid ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          // 16px text so iOS doesn't zoom on focus, and a 48px target, as tall as Apply.
          className="min-h-12 min-w-0 grow basis-24 px-4 py-2 font-mono text-base placeholder:font-sans"
        />
        {/* "Checking…" keeps the width it had, so the field doesn't shrink under the cursor. */}
        <Button type="submit" variant="outline" busy={checking || busy} className="w-32 max-w-full shrink-0 px-4">
          {checking ? "Checking…" : "Apply"}
        </Button>
      </div>
      {problem && (
        <p key={problem.n} ref={problemRef} id={problemId} role="alert" className="text-sm text-danger">
          {problem.text}
        </p>
      )}
    </form>
  );
}
