"use client";

import { useRef, useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { setSalesTargets } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { SALES_TRACKS, TRACK_LABELS, type SalesTargets, type SalesTrack } from "@/lib/sales";
import { adminButtonClass, adminInputClass } from "../admin-ui";
import SalesField, { fieldProps } from "./SalesField";
import { salesErrorText } from "./sales-text";

interface Props {
  targets: SalesTargets;
  onSaved: (targets: SalesTargets) => void;
}

/** New people to contact a day, one number a track. */
export default function SalesTargetsSheet({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Daily targets" subtitle="New people to contact each day." dismissLabel="Cancel">
      <TargetsForm {...props} />
    </Sheet>
  );
}

function TargetsForm({ targets, onSaved }: Props) {
  const { getAccessToken } = useAuth();
  const [wrong, setWrong] = useState<Partial<Record<SalesTrack, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  /** Marks the fields that are wrong, and goes to the first. */
  function refuse(errors: Partial<Record<SalesTrack, string>>) {
    setWrong(errors);
    const first = SALES_TRACKS.find((track) => errors[track]);
    if (first) formRef.current?.querySelector<HTMLElement>(`#target-${first}`)?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    // Empty isn't 0: that would switch the target off.
    const typed = (track: SalesTrack) => String(data.get(track) ?? "").trim();
    setError(null);
    refuse(Object.fromEntries(SALES_TRACKS.filter((track) => !/^\d{1,2}$/.test(typed(track))).map((track) => [track, "Enter a whole number from 0 to 99."])));
    if (SALES_TRACKS.some((track) => !/^\d{1,2}$/.test(typed(track)))) return;
    const next = { host: Number(typed("host")), venue: Number(typed("venue")), sponsor: Number(typed("sponsor")), funding: Number(typed("funding")) };
    setBusy(true);
    try {
      onSaved(await setSalesTargets(next, getAccessToken));
    } catch (err) {
      setError(salesErrorText(err, "Couldn’t save that. Try again."));
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} noValidate onSubmit={save} className="flex flex-col gap-4">
      {SALES_TRACKS.map((track) => (
        <SalesField key={track} id={`target-${track}`} label={TRACK_LABELS[track]} error={wrong[track]}>
          <input
            {...fieldProps(`target-${track}`, wrong[track])}
            name={track}
            type="number"
            inputMode="numeric"
            min={0}
            max={99}
            defaultValue={targets[track]}
            className={adminInputClass}
          />
        </SalesField>
      ))}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("primary")}>
        {busy ? "Saving…" : "Save targets"}
      </button>
    </form>
  );
}
