"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { FORM_HINT } from "@/components/dashboard/editor/form-styles";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { formatAudExact, formatCount } from "@/lib/analytics-format";
import { ApiError, type GetToken } from "@/lib/api/client";
import { deletePromoCode, updatePromoCode } from "@/lib/api/promo-codes";
import type { PromoCode, UpdatePromoCodeInput } from "@/lib/api/types";
import PromoField from "./PromoField";
import {
  PROMO_STATUS_TEXT,
  promoDayText,
  promoDiscountText,
  promoErrorsFrom,
  promoTicketsText,
  readLastDay,
  readLimit,
  todayIn,
  type PromoErrors,
  type PromoTicket,
} from "./promo-code-draft";
import { isUsedRefusal, promoErrorText } from "./promo-code-errors";

const OPEN_CHECKOUTS = "Checkouts already open can still be paid.";
const USED = "This code has been used at checkout, so it can’t be deleted. Turn it off instead.";
/** Label/Tag buttons at a 44px target, as the tracking links' row actions. */
const ACTION = "min-h-11";

/**
 * One promo code: what it takes off, how it's doing, and what can be done
 * with it (turn it off or on, change its limit or last day, delete it if
 * nobody has used it). One request at a time.
 */
export default function PromoCodeRow({
  eventId,
  code,
  tickets,
  timeZone,
  getToken,
  onChanged,
  onDeleted,
  announce,
}: {
  eventId: string;
  code: PromoCode;
  tickets: PromoTicket[];
  timeZone: string;
  getToken: GetToken;
  onChanged: (code: PromoCode) => void;
  onDeleted: (code: PromoCode) => void;
  /** Says it in the panel's status. */
  announce: (text: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const [busy, setBusy] = useState<"toggle" | "delete" | null>(null);
  const [failure, setFailure] = useState<{ text: string; n: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const sending = useRef(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"edit" | "delete" | "cancel" | null>(null);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    (target === "edit" ? editRef : target === "delete" ? deleteRef : cancelRef).current?.focus();
  });

  function fail(text: string) {
    setFailure((prev) => ({ text, n: (prev?.n ?? 0) + 1 }));
  }

  function clearMessages() {
    setFailure(null);
    setNote(null);
  }

  async function toggle() {
    if (sending.current) return;
    const turnOn = code.status === "off";
    sending.current = true;
    clearMessages();
    setBusy("toggle");
    try {
      onChanged(await updatePromoCode(eventId, code.promoCodeId, { active: turnOn }, getToken));
      setNote(turnOn ? null : OPEN_CHECKOUTS);
      announce(turnOn ? `${code.code} is turned on.` : `${code.code} is turned off. ${OPEN_CHECKOUTS}`);
    } catch (err) {
      fail(promoErrorText(err, "Couldn’t change it. Try again."));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  function askDelete() {
    clearMessages();
    // Orders have used it: the API would refuse, so there's nothing to confirm.
    if (code.orders > 0 || code.uses > 0) {
      setOpen(null);
      fail(USED);
      return;
    }
    setOpen("delete");
    pendingFocus.current = "cancel";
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
        setOpen(null);
        pendingFocus.current = "delete";
        fail(USED);
      } else fail(promoErrorText(err, "Couldn’t delete it. Try again."));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  // Which code a button is for, said but not shown.
  const word = <span className="sr-only">{code.code}</span>;
  return (
    <li data-promo-code-row={code.code} className="flex flex-col gap-3 py-5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 font-mono text-base leading-6 font-normal wrap-anywhere">{code.code}</h3>
        <StatusPill tone={code.status === "active" ? "green" : "grey"}>
          <span className="sr-only">Status: </span>
          {PROMO_STATUS_TEXT[code.status]}
        </StatusPill>
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <p className="text-foreground wrap-anywhere">
          {promoDiscountText(code)} <span aria-hidden="true">·</span> {promoTicketsText(code, tickets)}
        </p>
        {(code.maxUses !== null || code.endsOn !== null) && (
          <p className="font-mono text-xs leading-5 text-muted">
            {[
              code.maxUses !== null ? `${formatCount(code.uses)} of ${formatCount(code.maxUses)} used` : null,
              code.endsOn !== null ? `Last day ${promoDayText(code.endsOn)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {[
          ["Orders", formatCount(code.orders)],
          ["Revenue (gross)", formatAudExact(code.grossCents)],
        ].map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-2">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className={ACTION} busy={busy === "toggle"} onClick={() => void toggle()}>
          {code.status === "off" ? "Turn on" : "Turn off"} {word}
        </Button>
        <Button
          ref={editRef}
          variant="outline"
          size="sm"
          className={ACTION}
          aria-expanded={open === "edit"}
          onClick={() => {
            clearMessages();
            setOpen(open === "edit" ? null : "edit");
          }}
        >
          Edit {word}
        </Button>
        <Button ref={deleteRef} variant="danger" size="sm" className={ACTION} onClick={askDelete}>
          Delete {word}
        </Button>
      </div>

      {open === "edit" && (
        <EditForm
          eventId={eventId}
          code={code}
          timeZone={timeZone}
          getToken={getToken}
          onSaved={(next) => {
            setOpen(null);
            setNote(OPEN_CHECKOUTS);
            pendingFocus.current = "edit";
            announce(`${code.code} saved. ${OPEN_CHECKOUTS}`);
            onChanged(next);
          }}
          onCancel={() => {
            setOpen(null);
            pendingFocus.current = "edit";
          }}
        />
      )}

      {open === "delete" && (
        <div role="group" aria-labelledby={`${id}-confirm`} className="border-l-2 border-danger py-1 pl-4">
          <p id={`${id}-confirm`} className="text-sm font-semibold wrap-anywhere">
            Delete {code.code}?
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="danger" size="sm" className={ACTION} busy={busy === "delete"} onClick={() => void confirmDelete()}>
              {busy === "delete" ? "Deleting…" : "Yes, delete"}
            </Button>
            <Button
              ref={cancelRef}
              variant="outline"
              size="sm"
              className={ACTION}
              onClick={() => {
                clearMessages();
                setOpen(null);
                pendingFocus.current = "delete";
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {failure && (
        <Notice key={failure.n} tone="danger" role="alert">
          {failure.text}
        </Notice>
      )}
      {/* Said by the panel's status as it happens. */}
      {note && <p className="text-sm text-muted">{note}</p>}
    </li>
  );
}

/** A code's limit and last day: all that can change once it's made. Only what's different is sent. */
function EditForm({
  eventId,
  code,
  timeZone,
  getToken,
  onSaved,
  onCancel,
}: {
  eventId: string;
  code: PromoCode;
  timeZone: string;
  getToken: GetToken;
  onSaved: (code: PromoCode) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [limit, setLimit] = useState(code.maxUses === null ? "" : String(code.maxUses));
  const [lastDay, setLastDay] = useState(code.endsOn ?? "");
  const [errors, setErrors] = useState<PromoErrors>({});
  const [failure, setFailure] = useState<{ text: string; n: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const limitRef = useRef<HTMLInputElement>(null);
  const lastDayRef = useRef<HTMLInputElement>(null);
  const focusError = useRef(false);

  useEffect(() => limitRef.current?.focus(), []);
  useEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    (errors.maxUses ? limitRef : lastDayRef).current?.focus();
  }, [errors]);

  function showErrors(next: PromoErrors) {
    focusError.current = true;
    setErrors(next);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    setFailure(null);
    const maxUses = readLimit(limit);
    // A last day that's already over is only checked if it's changed, so a code that has ended can still get a new limit.
    const incomplete = lastDayRef.current?.validity.badInput === true;
    const endsOn = !incomplete && lastDay === (code.endsOn ?? "") ? { value: code.endsOn } : readLastDay(lastDay, incomplete, todayIn(timeZone));
    if ("error" in maxUses || "error" in endsOn) {
      showErrors({
        ...("error" in maxUses ? { maxUses: maxUses.error } : {}),
        ...("error" in endsOn ? { endsOn: endsOn.error } : {}),
      });
      return;
    }
    setErrors({});
    const change: UpdatePromoCodeInput = {
      ...(maxUses.value !== code.maxUses ? { maxUses: maxUses.value } : {}),
      ...(endsOn.value !== code.endsOn ? { endsOn: endsOn.value } : {}),
    };
    if (Object.keys(change).length === 0) {
      onCancel();
      return;
    }
    sending.current = true;
    setSaving(true);
    try {
      onSaved(await updatePromoCode(eventId, code.promoCodeId, change, getToken));
    } catch (err) {
      const { maxUses: limitError, endsOn: lastDayError } = promoErrorsFrom(err instanceof ApiError ? err.fieldErrors : undefined);
      if (limitError || lastDayError) showErrors({ maxUses: limitError, endsOn: lastDayError });
      else setFailure((prev) => ({ text: promoErrorText(err, "Couldn’t save. Try again."), n: (prev?.n ?? 0) + 1 }));
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} noValidate aria-label={`Edit ${code.code}`} className="flex flex-col gap-4 rounded-control border border-surface-border p-4">
      <PromoField
        ref={limitRef}
        id={`${id}-limit`}
        label="Limit (optional)"
        hint="How many orders can use it."
        error={errors.maxUses}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={limit}
        onChange={(e) => {
          setLimit(e.target.value);
          setErrors({ endsOn: errors.endsOn });
        }}
        className="max-w-32 tabular-nums"
      />
      <PromoField
        ref={lastDayRef}
        id={`${id}-last-day`}
        label="Last day (optional)"
        hint="Works until the end of this day, in the event’s time zone."
        error={errors.endsOn}
        type="date"
        min={todayIn(timeZone)}
        value={lastDay}
        onChange={(e) => {
          setLastDay(e.target.value);
          setErrors({ maxUses: errors.maxUses });
        }}
        className="max-w-48"
      />
      <p className={FORM_HINT}>{OPEN_CHECKOUTS}</p>
      {failure && (
        <Notice key={failure.n} tone="danger" role="alert">
          {failure.text}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className={ACTION} busy={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button variant="outline" size="sm" className={ACTION} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
