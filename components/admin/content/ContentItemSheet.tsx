"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import FormattingToolbar, { formattingHint, useTextFormatting } from "@/components/dashboard/FormattingToolbar";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { ApiError } from "@/lib/api/client";
import { createContentItem, deleteContentItem, getContentTrackingLinks, isContentChanged, updateContentItem } from "@/lib/api/content-board";
import { useAuth } from "@/lib/auth/AuthContext";
import { buildCampaignLink } from "@/lib/campaign-links";
import {
  campaignTag,
  CHANNEL_LABELS,
  CONTENT_CHANNELS,
  CONTENT_KINDS,
  CONTENT_MAX,
  CONTENT_STAGES,
  KIND_LABELS,
  longWhenText,
  melbourneInputParts,
  melbourneToIso,
  STAGE_LABELS,
  suggestedLinkParts,
  type ContentBoard,
  type ContentEventRef,
  type ContentItem,
  type ContentItemInput,
  type ContentStage,
  type TrackingLinkChoice,
} from "@/lib/content-board";
import { formatDayMonth } from "@/lib/format";
import { plainText } from "@/lib/formatted-text";
import { siteOrigin } from "@/lib/share-metadata";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import SalesField, { fieldProps } from "../sales/SalesField";
import SalesSelect from "../sales/SalesSelect";
import { CopyButton, errorText, resultsText } from "./content-parts";
import ContentEventPicker from "./ContentEventPicker";

/** What opens the sheet: an item to edit, or a new one (with its stage or day filled in). */
export type ItemSheetTarget = { id: string; stage?: ContentStage } | { id: null; stage?: ContentStage; day?: string };

interface Form {
  title: string;
  kind: ContentItemInput["kind"];
  channel: ContentItemInput["channel"];
  stage: ContentStage;
  date: string;
  time: string;
  eventId: string | null;
  campaignId: string;
  campaignUrl: string;
  trackingLinkId: string;
  script: string;
  postedUrl: string;
  ownerId: string;
  notes: string;
}

function formOf(item: ContentItem | null, target: ItemSheetTarget, me: string): Form {
  const when = item?.scheduledAt ? melbourneInputParts(item.scheduledAt) : { date: "day" in target && target.day ? target.day : "", time: "day" in target && target.day ? "10:00" : "" };
  return {
    title: item?.title ?? "",
    kind: item?.kind ?? "post",
    channel: item?.channel ?? "instagram",
    stage: target.stage ?? item?.stage ?? ("day" in target && target.day ? "scheduled" : "idea"),
    date: when.date,
    time: when.time,
    eventId: item?.eventId ?? null,
    campaignId: item?.campaignId ?? "",
    campaignUrl: item?.campaignUrl ?? "",
    trackingLinkId: item?.trackingLinkId ?? "",
    script: item?.script ?? "",
    postedUrl: item?.postedUrl ?? "",
    ownerId: item ? (item.ownerId ?? "") : me,
    notes: item?.notes ?? "",
  };
}

/**
 * An item, new or to edit (docs/architecture-content-board.md): the sheet over
 * every view. `onSaved` gets the item as saved; `onChanged` an item someone
 * else saved first (shown instead of what was typed, with a note).
 */
export default function ContentItemSheet({
  target,
  board,
  onClose,
  onSaved,
  onChanged,
  onDeleted,
}: {
  target: ItemSheetTarget | null;
  board: ContentBoard;
  onClose: () => void;
  onSaved: (item: ContentItem, verb: "Added" | "Saved") => void;
  /** Someone else saved it first: how it is now. */
  onChanged: (item: ContentItem) => void;
  onDeleted: (item: ContentItem) => void;
}) {
  const item = target?.id ? (board.items.find((i) => i.id === target.id) ?? null) : null;
  /** The item whose form was replaced by someone else's save. */
  const [changedId, setChangedId] = useState<string | null>(null);
  return (
    <Sheet open={target !== null} onClose={onClose} title={target?.id ? "Edit item" : "New item"} dismissLabel="Cancel">
      {item && changedId === item.id && (
        <Notice tone="danger" role="alert">
          Someone else changed this item, so it shows their version now. Make your change again.
        </Notice>
      )}
      {target && (target.id === null || item) && (
        // A new form for each item and each version someone else saved.
        <ItemForm
          key={`${target.id ?? "new"}:${item?.version ?? 0}`}
          item={item}
          target={target}
          board={board}
          onSaved={(saved, verb) => {
            setChangedId(null);
            onSaved(saved, verb);
          }}
          onChanged={(now) => {
            setChangedId(now.id);
            onChanged(now);
          }}
          onDeleted={onDeleted}
        />
      )}
      {target?.id && !item && <Notice tone="danger">This item isn’t on the board any more.</Notice>}
    </Sheet>
  );
}

function ItemForm({
  item,
  target,
  board,
  onSaved,
  onChanged,
  onDeleted,
}: {
  item: ContentItem | null;
  target: ItemSheetTarget;
  board: ContentBoard;
  onSaved: (item: ContentItem, verb: "Added" | "Saved") => void;
  onChanged: (item: ContentItem) => void;
  onDeleted: (item: ContentItem) => void;
}) {
  const { getAccessToken } = useAuth();
  const [form, setForm] = useState<Form>(() => formOf(item, target, board.me));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [links, setLinks] = useState<{ eventId: string; links: TrackingLinkChoice[] } | null>(null);
  const [origin, setOrigin] = useState("");
  /** An event just picked: not among the board's until it's saved. */
  const [picked, setPicked] = useState<ContentEventRef | null>(null);
  const scriptRef = useRef<HTMLTextAreaElement>(null);
  const formatting = useTextFormatting(scriptRef, (script) => setForm((f) => ({ ...f, script })));
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    const own = window.location.origin;
    queueMicrotask(() => setOrigin(siteOrigin() ?? own));
  }, []);

  const eventId = form.eventId;
  useEffect(() => {
    if (!eventId) return;
    let live = true;
    getContentTrackingLinks(eventId, getAccessToken)
      .then((res) => live && setLinks({ eventId, links: res.links }))
      .catch(() => live && setLinks({ eventId, links: [] }));
    return () => {
      live = false;
    };
  }, [eventId, getAccessToken]);
  const eventLinks = links && links.eventId === eventId ? links.links : [];

  const chosenEvent = form.eventId ? (board.events.find((e) => e.id === form.eventId) ?? (picked?.id === form.eventId ? picked : null)) : null;
  const campaign = board.campaigns.find((c) => c.id === form.campaignId) ?? null;

  function makeLink() {
    const parts = suggestedLinkParts({ channel: form.channel, kind: form.kind, title: form.title }, campaign?.name ?? null);
    const path = chosenEvent ? `/events/${chosenEvent.slug}` : "/";
    const link = origin ? buildCampaignLink({ origin, path, ...parts }) : null;
    if (link) set("campaignUrl", link);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setErrors({});
    setError(null);
    let scheduledAt: string | null = null;
    if (form.date || form.time) {
      try {
        scheduledAt = melbourneToIso(form.date, form.time || "00:00");
      } catch {
        setErrors({ scheduledAt: "Enter a date and time that happens in Melbourne." });
        return;
      }
    }
    const input: ContentItemInput = {
      title: form.title,
      kind: form.kind,
      channel: form.channel,
      stage: form.stage,
      eventId: form.eventId,
      campaignId: form.campaignId || null,
      campaignUrl: form.campaignUrl.trim(),
      trackingLinkId: form.eventId ? form.trackingLinkId || null : null,
      script: form.script,
      scheduledAt,
      postedUrl: form.postedUrl.trim(),
      ownerId: form.ownerId || null,
      notes: form.notes,
    };
    if (!input.title.trim()) return setErrors({ title: "Give it a title." });
    if (input.stage === "scheduled" && !scheduledAt) return setErrors({ scheduledAt: "Choose when it goes out." });
    setBusy(true);
    try {
      const saved = item ? await updateContentItem(item.id, item.version, input, getAccessToken) : await createContentItem(input, getAccessToken);
      onSaved(saved, item ? "Saved" : "Added");
    } catch (err) {
      setBusy(false);
      if (isContentChanged(err) && err instanceof ApiError && err.body?.item) {
        // Their version replaces this form (a new key), with a note saying why.
        onChanged(err.body.item as ContentItem);
        return;
      }
      const fields = err instanceof ApiError ? (err.fieldErrors ?? {}) : {};
      if (Object.keys(fields).length) setErrors(fields);
      else setError(errorText(err, "Couldn’t save that. Try again."));
    }
  }

  async function remove() {
    if (!item || busy) return;
    setBusy(true);
    try {
      await deleteContentItem(item.id, getAccessToken);
      onDeleted(item);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 404) onDeleted(item);
      else setError(errorText(err, "Couldn’t delete it. Try again."));
    }
  }

  const tag = form.campaignUrl ? campaignTag(form.campaignUrl) : null;
  const results = item ? resultsText(item) : null;
  const caption = plainText(form.script);

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-4" data-content-sheet="">
      <SalesField id="content-title" label="Title" error={errors.title}>
        <input {...fieldProps("content-title", errors.title)} maxLength={CONTENT_MAX.title} autoComplete="off" value={form.title} onChange={(e) => set("title", e.target.value)} className={adminInputClass} />
      </SalesField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SalesField id="content-kind" label="Type" error={errors.kind}>
          <SalesSelect {...fieldProps("content-kind", errors.kind)} value={form.kind} onChange={(e) => set("kind", e.target.value as Form["kind"])}>
            {CONTENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </SalesSelect>
        </SalesField>
        <SalesField id="content-channel" label="Channel" error={errors.channel}>
          <SalesSelect {...fieldProps("content-channel", errors.channel)} value={form.channel} onChange={(e) => set("channel", e.target.value as Form["channel"])}>
            {CONTENT_CHANNELS.map((channel) => (
              <option key={channel} value={channel}>
                {CHANNEL_LABELS[channel]}
              </option>
            ))}
          </SalesSelect>
        </SalesField>
        <SalesField id="content-stage" label="Stage" error={errors.stage}>
          <SalesSelect {...fieldProps("content-stage", errors.stage)} value={form.stage} onChange={(e) => set("stage", e.target.value as ContentStage)}>
            {CONTENT_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABELS[stage]}
              </option>
            ))}
          </SalesSelect>
        </SalesField>
        <SalesField id="content-owner" label="Owner" error={errors.ownerId}>
          <SalesSelect {...fieldProps("content-owner", errors.ownerId)} value={form.ownerId} onChange={(e) => set("ownerId", e.target.value)}>
            <option value="">No owner</option>
            {board.team.map((person) => (
              <option key={person.id} value={person.id}>
                {person.id === board.me ? `${person.name} (you)` : person.name}
              </option>
            ))}
          </SalesSelect>
        </SalesField>
      </div>

      <fieldset className="flex flex-col gap-2" aria-describedby={errors.scheduledAt ? "content-when-error" : "content-when-hint"}>
        <legend className={`mb-2 ${T.bodySStrong}`}>When it goes out</legend>
        <div className="grid grid-cols-2 gap-4">
          <label className="flex flex-col gap-1">
            <span className={`${T.bodyS} text-muted`}>Date</span>
            <input type="date" aria-invalid={errors.scheduledAt ? true : undefined} value={form.date} onChange={(e) => set("date", e.target.value)} className={adminInputClass} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={`${T.bodyS} text-muted`}>Time</span>
            <input type="time" aria-invalid={errors.scheduledAt ? true : undefined} value={form.time} onChange={(e) => set("time", e.target.value)} className={adminInputClass} />
          </label>
        </div>
        <p id="content-when-hint" className={`${T.bodyS} text-muted`}>
          {whenHint(form.date, form.time)}
        </p>
        {errors.scheduledAt && (
          <p id="content-when-error" className="text-sm text-danger error-icon">
            {errors.scheduledAt}
          </p>
        )}
      </fieldset>

      <SalesField id="content-campaign" label="Campaign" error={errors.campaignId}>
        <SalesSelect {...fieldProps("content-campaign", errors.campaignId)} value={form.campaignId} onChange={(e) => set("campaignId", e.target.value)}>
          <option value="">No campaign</option>
          {board.campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SalesSelect>
      </SalesField>

      <ContentEventPicker
        id="content-event"
        label="Event"
        max={1}
        error={errors.eventId}
        chosen={chosenEvent ? [chosenEvent] : []}
        onChange={(events) => {
          setPicked(events[0] ?? null);
          setForm((f) => ({ ...f, eventId: events[0]?.id ?? null, trackingLinkId: "" }));
        }}
      />

      {form.eventId && (
        <SalesField id="content-tracking" label="Tracking link" error={errors.trackingLinkId}>
          <SalesSelect {...fieldProps("content-tracking", errors.trackingLinkId)} value={form.trackingLinkId} onChange={(e) => set("trackingLinkId", e.target.value)}>
            <option value="">None</option>
            {eventLinks.map((link) => (
              <option key={link.id} value={link.id}>
                {link.label}
              </option>
            ))}
          </SalesSelect>
          <p className={`${T.bodyS} text-muted`}>The organiser makes these in their event’s analytics. Views and tickets sold through it show here.</p>
        </SalesField>
      )}

      <SalesField id="content-link" label="Campaign link" error={errors.campaignUrl}>
        <input
          {...fieldProps("content-link", errors.campaignUrl)}
          type="url"
          inputMode="url"
          maxLength={CONTENT_MAX.url}
          autoComplete="off"
          placeholder="Paste a link from Campaign links"
          value={form.campaignUrl}
          onChange={(e) => set("campaignUrl", e.target.value)}
          className={adminInputClass}
        />
        <span className="flex flex-wrap items-center gap-x-4">
          <button type="button" onClick={makeLink} disabled={!origin} className={adminTextButtonClass}>
            Make one from this item
          </button>
          <CopyButton text={form.campaignUrl.trim()} label="Copy link" />
        </span>
      </SalesField>

      <div className="flex flex-col gap-2">
        <label htmlFor="content-script" className={T.bodySStrong}>
          Script or caption
        </label>
        <FormattingToolbar controls="content-script" formatting={formatting} />
        <textarea
          ref={scriptRef}
          {...fieldProps("content-script", errors.script)}
          rows={6}
          maxLength={CONTENT_MAX.script}
          value={form.script}
          onKeyDown={formatting.onKeyDown}
          onChange={(e) => set("script", e.target.value)}
          aria-describedby={errors.script ? "content-script-error" : "content-script-hint"}
          className={`${adminInputClass} resize-y`}
        />
        <p id="content-script-hint" className={`${T.bodyS} text-muted`}>
          {formattingHint(formatting.apple)}
        </p>
        {errors.script && (
          <p id="content-script-error" className="text-sm text-danger error-icon">
            {errors.script}
          </p>
        )}
        <CopyButton text={caption} label="Copy caption" />
      </div>

      <SalesField id="content-posted" label="Posted link" error={errors.postedUrl}>
        <input
          {...fieldProps("content-posted", errors.postedUrl)}
          type="url"
          inputMode="url"
          maxLength={CONTENT_MAX.url}
          autoComplete="off"
          placeholder="https://"
          value={form.postedUrl}
          onChange={(e) => set("postedUrl", e.target.value)}
          className={adminInputClass}
        />
      </SalesField>

      <SalesField id="content-notes" label="Notes" error={errors.notes}>
        <textarea {...fieldProps("content-notes", errors.notes)} rows={3} maxLength={CONTENT_MAX.notes} value={form.notes} onChange={(e) => set("notes", e.target.value)} className={`${adminInputClass} resize-y`} />
      </SalesField>

      {item && (results || tag) && (
        <section aria-labelledby="content-results" className="flex flex-col gap-1 border-t border-foreground pt-3">
          <h3 id="content-results" className={T.bodySStrong}>
            Results
          </h3>
          {results && item.results && (
            <p className={T.bodyS}>
              <span className={T.monoM}>{results}</span> through “{item.results.label}”
            </p>
          )}
          {tag && <p className={`${T.bodyS} text-muted`}>{`Clicks and sales from the campaign link are in usage analytics, under campaign “${tag}”.`}</p>}
        </section>
      )}

      {item && (
        <p className={`${T.monoS} text-muted`}>
          {`Added ${formatDayMonth(item.createdAt)}${item.createdBy ? ` by ${nameOf(board, item.createdBy)}` : ""} · changed ${formatDayMonth(item.updatedAt)}${
            item.updatedBy ? ` by ${nameOf(board, item.updatedBy)}` : ""
          }`}
        </p>
      )}

      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("primary", "w-full")}>
        {busy ? "Saving…" : item ? "Save" : "Add"}
      </button>
      {item &&
        (confirmDelete ? (
          <div className="flex flex-wrap items-center gap-4" role="group" aria-label="Delete this item?">
            <p className={T.bodySStrong}>Delete this item?</p>
            <button type="button" onClick={remove} aria-disabled={busy || undefined} className={adminButtonClass("outline")}>
              Delete
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className={adminTextButtonClass}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className={`${adminTextButtonClass} self-start`}>
            Delete item
          </button>
        ))}
    </form>
  );
}

/** The chosen time in words (the date field's order follows the browser's language), or what the fields take. */
function whenHint(date: string, time: string): string {
  if (!date) return "Melbourne time.";
  try {
    return `${longWhenText(melbourneToIso(date, time || "00:00"))}, Melbourne time.`;
  } catch {
    return "Melbourne time.";
  }
}

const nameOf = (board: ContentBoard, id: string) => board.team.find((p) => p.id === id)?.name ?? "someone no longer on the team";
