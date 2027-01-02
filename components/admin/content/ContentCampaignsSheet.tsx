"use client";

import { useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { ApiError } from "@/lib/api/client";
import { createContentCampaign, deleteContentCampaign, isContentChanged, updateContentCampaign } from "@/lib/api/content-board";
import { useAuth } from "@/lib/auth/AuthContext";
import { CONTENT_MAX, MAX_CAMPAIGN_EVENTS, type ContentBoard, type ContentCampaign, type ContentEventRef } from "@/lib/content-board";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import SalesField, { fieldProps } from "../sales/SalesField";
import { errorText } from "./content-parts";
import ContentEventPicker from "./ContentEventPicker";

const DAY_TEXT = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const dayText = (day: string) => DAY_TEXT.format(new Date(`${day}T00:00:00Z`));

/** "5 Jan 2027 to 9 Feb 2027", or whichever end there is. */
export function campaignDates(c: Pick<ContentCampaign, "startsOn" | "endsOn">): string | null {
  if (c.startsOn && c.endsOn) return `${dayText(c.startsOn)} to ${dayText(c.endsOn)}`;
  if (c.startsOn) return `From ${dayText(c.startsOn)}`;
  if (c.endsOn) return `Until ${dayText(c.endsOn)}`;
  return null;
}

/**
 * Campaigns: the list, and one to add or edit in the same sheet. An item
 * belongs to one campaign at most; deleting a campaign leaves its items in none.
 */
export default function ContentCampaignsSheet({
  open,
  board,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  board: ContentBoard;
  onClose: () => void;
  onSaved: (campaign: ContentCampaign, events: ContentEventRef[], verb: "Added" | "Saved") => void;
  onDeleted: (campaign: ContentCampaign) => void;
}) {
  /** null: the list; "new", or a campaign's id. */
  const [editing, setEditing] = useState<string | null>(null);
  const campaign = editing && editing !== "new" ? (board.campaigns.find((c) => c.id === editing) ?? null) : null;
  const close = () => {
    setEditing(null);
    onClose();
  };

  return (
    <Sheet open={open} onClose={close} title={editing === "new" ? "New campaign" : campaign ? "Edit campaign" : "Campaigns"} dismissLabel="Close">
      {editing === null ? (
        <div className="flex flex-col gap-4">
          {board.campaigns.length === 0 ? (
            <p className={`${T.bodyS} text-muted`}>No campaigns yet. A campaign groups posts for a launch or an event.</p>
          ) : (
            <ul className="flex flex-col">
              {board.campaigns.map((c) => {
                const count = board.items.filter((item) => item.campaignId === c.id).length;
                const dates = campaignDates(c);
                return (
                  <li key={c.id} data-content-campaign={c.id} className="flex items-start justify-between gap-4 border-b border-surface-border py-3">
                    <div className="min-w-0">
                      <p className={`break-words ${T.bodySStrong}`}>{c.name}</p>
                      {c.goal && <p className={`break-words ${T.bodyS} text-muted`}>{c.goal}</p>}
                      <p className={`${T.monoS} text-muted`}>{[dates, `${count} ${count === 1 ? "item" : "items"}`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <button type="button" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c.id)} className={adminTextButtonClass}>
                      Edit
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" onClick={() => setEditing("new")} className={adminButtonClass("outline", "w-full")}>
            New campaign
          </button>
        </div>
      ) : (
        <CampaignForm
          key={`${editing}:${campaign?.version ?? 0}`}
          campaign={campaign}
          board={board}
          onBack={() => setEditing(null)}
          onSaved={(saved, events, verb) => {
            setEditing(null);
            onSaved(saved, events, verb);
          }}
          onDeleted={(gone) => {
            setEditing(null);
            onDeleted(gone);
          }}
        />
      )}
    </Sheet>
  );
}

function CampaignForm({
  campaign,
  board,
  onBack,
  onSaved,
  onDeleted,
}: {
  campaign: ContentCampaign | null;
  board: ContentBoard;
  onBack: () => void;
  onSaved: (campaign: ContentCampaign, events: ContentEventRef[], verb: "Added" | "Saved") => void;
  onDeleted: (campaign: ContentCampaign) => void;
}) {
  const { getAccessToken } = useAuth();
  const [name, setName] = useState(campaign?.name ?? "");
  const [goal, setGoal] = useState(campaign?.goal ?? "");
  const [startsOn, setStartsOn] = useState(campaign?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(campaign?.endsOn ?? "");
  const [events, setEvents] = useState<ContentEventRef[]>(() => (campaign?.eventIds ?? []).flatMap((id) => board.events.filter((e) => e.id === id)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setErrors({});
    setError(null);
    if (!name.trim()) return setErrors({ name: "Give the campaign a name." });
    const input = { name, goal, startsOn: startsOn || null, endsOn: endsOn || null, eventIds: events.map((e) => e.id) };
    setBusy(true);
    try {
      const saved = campaign ? await updateContentCampaign(campaign.id, campaign.version, input, getAccessToken) : await createContentCampaign(input, getAccessToken);
      onSaved(saved, events, campaign ? "Saved" : "Added");
    } catch (err) {
      setBusy(false);
      if (isContentChanged(err)) return setError("Someone else changed this campaign. Close it and open it again to see their changes.");
      const fields = err instanceof ApiError ? (err.fieldErrors ?? {}) : {};
      if (Object.keys(fields).length) setErrors(fields);
      else setError(errorText(err, "Couldn’t save that. Try again."));
    }
  }

  async function remove() {
    if (!campaign || busy) return;
    setBusy(true);
    try {
      await deleteContentCampaign(campaign.id, getAccessToken);
      onDeleted(campaign);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 404) onDeleted(campaign);
      else setError(errorText(err, "Couldn’t delete it. Try again."));
    }
  }

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-4" data-content-campaign-form="">
      <button type="button" onClick={onBack} className={`${adminTextButtonClass} self-start`}>
        All campaigns
      </button>
      <SalesField id="campaign-name" label="Name" error={errors.name}>
        <input {...fieldProps("campaign-name", errors.name)} maxLength={CONTENT_MAX.campaignName} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className={adminInputClass} />
      </SalesField>
      <SalesField id="campaign-goal" label="Goal" error={errors.goal}>
        <textarea {...fieldProps("campaign-goal", errors.goal)} rows={2} maxLength={CONTENT_MAX.goal} value={goal} onChange={(e) => setGoal(e.target.value)} className={`${adminInputClass} resize-y`} />
      </SalesField>
      <div className="grid grid-cols-2 gap-4">
        <SalesField id="campaign-starts" label="Starts" error={errors.startsOn}>
          <input {...fieldProps("campaign-starts", errors.startsOn)} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={adminInputClass} />
        </SalesField>
        <SalesField id="campaign-ends" label="Ends" error={errors.endsOn}>
          <input {...fieldProps("campaign-ends", errors.endsOn)} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={adminInputClass} />
        </SalesField>
      </div>
      {campaignDates({ startsOn: startsOn || null, endsOn: endsOn || null }) && (
        <p className={`${T.bodyS} text-muted`}>{campaignDates({ startsOn: startsOn || null, endsOn: endsOn || null })}</p>
      )}
      <ContentEventPicker id="campaign-events" label="Events" max={MAX_CAMPAIGN_EVENTS} chosen={events} onChange={setEvents} error={errors.eventIds} />
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("primary", "w-full")}>
        {busy ? "Saving…" : campaign ? "Save" : "Add campaign"}
      </button>
      {campaign &&
        (confirmDelete ? (
          <div className="flex flex-wrap items-center gap-4" role="group" aria-label="Delete this campaign?">
            <p className={T.bodySStrong}>Delete this campaign? Its items stay, in no campaign.</p>
            <button type="button" onClick={remove} aria-disabled={busy || undefined} className={adminButtonClass("outline")}>
              Delete
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className={adminTextButtonClass}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className={`${adminTextButtonClass} self-start`}>
            Delete campaign
          </button>
        ))}
    </form>
  );
}
