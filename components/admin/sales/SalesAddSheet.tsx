"use client";

import { useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { addSalesPeople } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { MAX_PASTED_PEOPLE, parsePastedPeople, SALES_TRACKS, TRACK_LABELS, type SalesPerson, type SalesTrack } from "@/lib/sales";
import { actionErrorText } from "../action-error";
import { adminButtonClass, AdminChip, AdminChips, adminInputClass, T } from "../admin-ui";
import SalesField, { fieldProps } from "./SalesField";

type OnAdded = (people: SalesPerson[], skipped: number, stopped: number) => void;

/** Adds one person or a pasted list: a line each, checked as it's typed. */
export default function SalesAddSheet({
  open,
  track,
  onClose,
  onAdded,
}: {
  open: boolean;
  /** The column chosen to start with. */
  track: SalesTrack;
  onClose: () => void;
  onAdded: OnAdded;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Add people" dismissLabel="Cancel">
      <AddForm startTrack={track} onAdded={onAdded} />
    </Sheet>
  );
}

function AddForm({ startTrack, onAdded }: { startTrack: SalesTrack; onAdded: OnAdded }) {
  const { getAccessToken } = useAuth();
  const [track, setTrack] = useState<SalesTrack>(startTrack);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const people = parsePastedPeople(text);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (people.length === 0) return setError("Type or paste at least one person.");
    if (people.length > MAX_PASTED_PEOPLE) return setError(`Add at most ${MAX_PASTED_PEOPLE} at a time.`);
    setBusy(true);
    setError(null);
    try {
      const added = await addSalesPeople(people.map((p) => ({ ...p, track })), getAccessToken);
      onAdded(added.people, added.skipped, added.stopped);
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t add them. Try again."));
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-4">
      <AdminChips label="Add them to">
        {SALES_TRACKS.map((value) => (
          <AdminChip key={value} pressed={track === value} onClick={() => setTrack(value)}>
            {TRACK_LABELS[value]}
          </AdminChip>
        ))}
      </AdminChips>
      <SalesField id="sales-paste" label="One per line: business, name, email, website">
        <textarea
          {...fieldProps("sales-paste")}
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Night Market, Sam Lee, sam@example.com, example.com"
          className={`${adminInputClass} resize-y`}
        />
      </SalesField>
      <p className={`${T.bodyS} text-muted`}>You can paste rows straight from a spreadsheet.</p>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="submit" disabled={busy} className={adminButtonClass("primary")}>
        {busy ? "Adding…" : people.length > 1 ? `Add ${people.length} people` : "Add"}
      </button>
    </form>
  );
}
