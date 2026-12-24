"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { FORM_HINT, FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { createPromoCode } from "@/lib/api/promo-codes";
import { ApiError, type GetToken } from "@/lib/api/client";
import type { PromoCode } from "@/lib/api/types";
import { formatAud } from "@/lib/format";
import { isGroupTicket } from "@/lib/ticket-groups";
import PromoField, { PromoFieldError } from "./PromoField";
import {
  EMPTY_PROMO_DRAFT,
  isFreeDraft,
  PROMO_FIELDS,
  promoErrorsFrom,
  readPromoDraft,
  todayIn,
  type PromoDraft,
  type PromoErrors,
  type PromoTicket,
} from "./promo-code-draft";
import { promoErrorText } from "./promo-code-errors";

/** A radio drawn as the event editor's category chips: the chosen one has the 2px orange edge (and is checked). */
const chipClass = (checked: boolean) =>
  `inline-flex min-h-11 cursor-pointer items-center justify-center rounded-control bg-background px-4 py-2 text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-foreground ${
    checked ? "border-2 border-signal" : "border border-foreground hover:bg-surface"
  }`;

/**
 * A new promo code: the code, what it takes off each ticket, which tickets,
 * and optionally a limit and a last day. A form of its own that saves at once
 * (nothing waits for the event's Save changes). What's typed is checked here
 * first, then by the API; either way the first field with an error gets the
 * focus, and its error describes it.
 */
export default function PromoCodeForm({
  eventId,
  tickets,
  timeZone,
  getToken,
  onCreated,
  onRefused,
  onCancel,
}: {
  eventId: string;
  tickets: PromoTicket[];
  timeZone: string;
  getToken: GetToken;
  onCreated: (code: PromoCode) => void;
  /** The API won't take another code for this event (it has the most it can, say): the list may be out of date. */
  onRefused: () => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<PromoDraft>(EMPTY_PROMO_DRAFT);
  const [errors, setErrors] = useState<PromoErrors>({});
  const [failure, setFailure] = useState<{ text: string; n: number } | null>(null);
  const [creating, setCreating] = useState(false);
  // A second press in the same moment, before "Creating…" has rendered, makes no second code.
  const sending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const lastDayRef = useRef<HTMLInputElement>(null);
  const focusError = useRef(false);

  useEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    const first = PROMO_FIELDS.find((field) => errors[field]);
    formRef.current?.querySelector<HTMLElement>(`[data-promo-field="${first}"] :is(input, [tabindex])`)?.focus();
  }, [errors]);

  function edit(change: Partial<PromoDraft>, ...fields: (keyof PromoErrors)[]) {
    setDraft((prev) => ({ ...prev, ...change }));
    setFailure(null);
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([field]) => !fields.some((f) => f === field))));
  }

  function showErrors(next: PromoErrors) {
    focusError.current = true;
    setErrors(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    setFailure(null);
    const read = readPromoDraft(draft, {
      lastDayIncomplete: lastDayRef.current?.validity.badInput === true,
      today: todayIn(timeZone),
    });
    if ("errors" in read) {
      showErrors(read.errors);
      return;
    }
    setErrors({});
    sending.current = true;
    setCreating(true);
    try {
      onCreated(await createPromoCode(eventId, read.input, getToken));
    } catch (err) {
      const fields = promoErrorsFrom(err instanceof ApiError ? err.fieldErrors : undefined);
      if (Object.keys(fields).length > 0) showErrors(fields);
      else {
        setFailure((prev) => ({ text: promoErrorText(err, "Couldn’t create the code. Try again."), n: (prev?.n ?? 0) + 1 }));
        if (err instanceof ApiError && err.status === 409) onRefused();
      }
    } finally {
      sending.current = false;
      setCreating(false);
    }
  }

  const amountHint = `${id}-amount-hint`;
  const ticketsError = `${id}-tickets-error`;
  const percent = draft.kind === "percent";
  return (
    <form ref={formRef} onSubmit={submit} noValidate aria-label="New promo code" data-promo-form="" className="flex flex-col gap-6">
      <div data-promo-field="code">
        <PromoField
          id={`${id}-code`}
          label="Code"
          hint="3 to 20 letters and numbers, like EARLY20."
          error={errors.code}
          type="text"
          value={draft.code}
          onChange={(e) => edit({ code: e.target.value }, "code")}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono"
        />
      </div>

      <fieldset className="min-w-0">
        <legend className={`mb-2 ${FORM_LABEL}`}>Discount</legend>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {(["percent", "dollars"] as const).map((kind) => (
              <label key={kind} className={chipClass(draft.kind === kind)}>
                <input
                  type="radio"
                  name={`${id}-kind`}
                  checked={draft.kind === kind}
                  onChange={() => edit({ kind, amount: "" }, "amount")}
                  className="sr-only"
                />
                {kind === "percent" ? "Percentage" : "Dollar amount"}
              </label>
            ))}
          </div>
          {/* "20 % off each ticket", "A$ 5 off each ticket": the words round the box are its name's too. */}
          <div data-promo-field="amount" className="flex flex-wrap items-center gap-2 text-base text-foreground">
            {!percent && <span aria-hidden="true">A$</span>}
            <input
              type="text"
              inputMode={percent ? "numeric" : "decimal"}
              autoComplete="off"
              value={draft.amount}
              onChange={(e) => edit({ amount: e.target.value }, "amount")}
              aria-label={percent ? "Percent off each ticket" : "Dollars off each ticket"}
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? `${id}-amount-error ${amountHint}` : amountHint}
              className={`${FORM_INPUT} w-24! tabular-nums`}
            />
            <span aria-hidden="true">{percent ? "% off each ticket" : "off each ticket"}</span>
          </div>
          {errors.amount && <PromoFieldError id={`${id}-amount-error`}>{errors.amount}</PromoFieldError>}
          <p id={amountHint} className={FORM_HINT}>
            A paid ticket never goes below A$1.00.{" "}
            {percent ? "Only 100% off makes it free, up to 4 per booking." : "Only a 100% code makes tickets free."}
            {percent && tickets.some(isGroupTicket) && " A group ticket can’t be made free."}
          </p>
          {/* Always there, so it's read out when 100 is typed. */}
          <p role="status" className="text-sm text-foreground empty:-mt-2">
            {isFreeDraft(draft) && "Use a longer code and set a limit. Anyone who has this code gets in free."}
          </p>
        </div>
      </fieldset>

      {/* One paid ticket: there's nothing to choose. */}
      {tickets.length > 1 && (
        <fieldset
          data-promo-field="ticketTypeIds"
          className="min-w-0"
          aria-describedby={errors.ticketTypeIds ? ticketsError : undefined}
        >
          <legend className={`mb-2 ${FORM_LABEL}`}>Tickets</legend>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              {[true, false].map((all) => (
                <label key={String(all)} className={chipClass((draft.ticketTypeIds === null) === all)}>
                  <input
                    type="radio"
                    name={`${id}-tickets`}
                    checked={(draft.ticketTypeIds === null) === all}
                    onChange={() => edit({ ticketTypeIds: all ? null : [] }, "ticketTypeIds")}
                    className="sr-only"
                  />
                  {all ? "All paid tickets" : "Choose tickets"}
                </label>
              ))}
            </div>
            {draft.ticketTypeIds !== null &&
              tickets.map((ticket) => {
                const chosen = draft.ticketTypeIds ?? [];
                return (
                  <label key={ticket.id} className="flex min-h-11 items-center gap-3 text-base text-foreground">
                    <input
                      type="checkbox"
                      checked={chosen.includes(ticket.id)}
                      onChange={(e) =>
                        edit(
                          { ticketTypeIds: e.target.checked ? [...chosen, ticket.id] : chosen.filter((other) => other !== ticket.id) },
                          "ticketTypeIds",
                        )
                      }
                      className="size-5 shrink-0"
                    />
                    <span className="min-w-0 wrap-anywhere">
                      {ticket.name} <span className="text-sm text-muted tabular-nums">{formatAud(ticket.priceCents)}</span>
                    </span>
                  </label>
                );
              })}
            {errors.ticketTypeIds && <PromoFieldError id={ticketsError}>{errors.ticketTypeIds}</PromoFieldError>}
          </div>
        </fieldset>
      )}
      {/* With one ticket the API's word on it still has to be seen. */}
      {tickets.length <= 1 && errors.ticketTypeIds && (
        <div data-promo-field="ticketTypeIds">
          <p tabIndex={-1} className="text-sm text-foreground">
            {errors.ticketTypeIds}
          </p>
        </div>
      )}

      <div data-promo-field="maxUses">
        <PromoField
          id={`${id}-limit`}
          label="Limit (optional)"
          hint="How many orders can use it."
          error={errors.maxUses}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={draft.limit}
          onChange={(e) => edit({ limit: e.target.value }, "maxUses")}
          className="max-w-32 tabular-nums"
        />
      </div>

      <div data-promo-field="endsOn">
        <PromoField
          ref={lastDayRef}
          id={`${id}-last-day`}
          label="Last day (optional)"
          hint="Works until the end of this day, in the event’s time zone."
          error={errors.endsOn}
          type="date"
          min={todayIn(timeZone)}
          value={draft.lastDay}
          onChange={(e) => edit({ lastDay: e.target.value }, "endsOn")}
          className="max-w-48"
        />
      </div>

      <div className="flex flex-col gap-3">
        <p className={FORM_HINT}>
          Anyone with the code can use it. If it’s only for some people, pick one that’s hard to guess and set a limit.
        </p>
        {failure && (
          <Notice key={failure.n} tone="danger" role="alert">
            {failure.text}
          </Notice>
        )}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" busy={creating}>
            {creating ? "Creating…" : "Create code"}
          </Button>
          {onCancel && (
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
