"use client";

import { useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { setSalesTargets } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { SALES_TRACKS, TRACK_LABELS, type SalesTargets } from "@/lib/sales";
import { actionErrorText } from "../action-error";
import { adminButtonClass, adminInputClass } from "../admin-ui";
import SalesField, { fieldProps } from "./SalesField";

interface Props {
  targets: SalesTargets;
  onSaved: (targets: SalesTargets) => void;
}

/** New people to contact a day, one number a column. */
export default function SalesTargetsSheet({ open, onClose, ...props }: Props & { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Daily targets" subtitle="New people to contact each day." dismissLabel="Cancel">
      <TargetsForm {...props} />
    </Sheet>
  );
}

function TargetsForm({ targets, onSaved }: Props) {
  const { getAccessToken } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const next = { host: Number(data.get("host")), venue: Number(data.get("venue")), sponsor: Number(data.get("sponsor")), funding: Number(data.get("funding")) };
    if (Object.values(next).some((n) => !Number.isInteger(n) || n < 0 || n > 99)) {
      setError("Enter whole numbers from 0 to 99.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(await setSalesTargets(next, getAccessToken));
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t save that. Try again."));
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-4">
      {SALES_TRACKS.map((track) => (
        <SalesField key={track} id={`target-${track}`} label={TRACK_LABELS[track]}>
          <input
            {...fieldProps(`target-${track}`)}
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
      <button type="submit" disabled={busy} className={adminButtonClass("primary")}>
        {busy ? "Saving…" : "Save targets"}
      </button>
    </form>
  );
}
