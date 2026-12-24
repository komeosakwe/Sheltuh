"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { FORM_HINT } from "@/components/dashboard/editor/form-styles";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { ApiError, type GetToken } from "@/lib/api/client";
import { updatePromoCode } from "@/lib/api/promo-codes";
import type { PromoCode, UpdatePromoCodeInput } from "@/lib/api/types";
import PromoLimitFields from "./PromoLimitFields";
import { OPEN_CHECKOUTS, promoErrorsFrom, readLastDay, readLimit, todayIn, type PromoErrors } from "./promo-code-draft";
import { promoErrorText } from "./promo-code-errors";

/** A code's limit and last day: all that can change once it's made. Only what's different is sent. */
export default function PromoCodeEditForm({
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
      <PromoLimitFields
        id={id}
        timeZone={timeZone}
        limit={limit}
        lastDay={lastDay}
        errors={errors}
        limitRef={limitRef}
        lastDayRef={lastDayRef}
        onLimit={(next) => {
          setLimit(next);
          setErrors({ endsOn: errors.endsOn });
        }}
        onLastDay={(next) => {
          setLastDay(next);
          setErrors({ maxUses: errors.maxUses });
        }}
      />
      <p className={FORM_HINT}>{OPEN_CHECKOUTS}</p>
      {failure && (
        <Notice key={failure.n} tone="danger" role="alert">
          {failure.text}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="min-h-11" busy={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button variant="outline" size="sm" className="min-h-11" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
