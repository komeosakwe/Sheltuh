"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api/client";
import { CHANNEL_LABELS, KIND_LABELS, STAGE_LABELS, whenText, type ContentBoard, type ContentItem } from "@/lib/content-board";
import { adminTagClass, adminTextButtonClass, T } from "../admin-ui";

/** The board's lookups: names of people, events and campaigns by id. */
export interface Lookups {
  people: ReadonlyMap<string, string>;
  events: ReadonlyMap<string, string>;
  campaigns: ReadonlyMap<string, string>;
}

export function lookups(board: ContentBoard): Lookups {
  return {
    people: new Map(board.team.map((person) => [person.id, person.name])),
    events: new Map(board.events.map((event) => [event.id, event.title])),
    campaigns: new Map(board.campaigns.map((campaign) => [campaign.id, campaign.name])),
  };
}

/** "Reel or video · Instagram"; just "Email" for an email by email. */
export const kindLine = (item: Pick<ContentItem, "kind" | "channel">) =>
  item.kind === "email" && item.channel === "email" ? KIND_LABELS.email : `${KIND_LABELS[item.kind]} · ${CHANNEL_LABELS[item.channel]}`;

/** When it goes out, or went out, in Melbourne. */
export const scheduleText = (item: ContentItem) => (item.scheduledAt ? whenText(item.scheduledAt) : null);

/** Tickets through its tracking link, in words. */
export function resultsText(item: ContentItem): string | null {
  const r = item.results;
  if (!r) return null;
  return `${r.views.toLocaleString("en-AU")} ${r.views === 1 ? "view" : "views"} · ${r.ticketsSold.toLocaleString("en-AU")} ${r.ticketsSold === 1 ? "ticket" : "tickets"} sold`;
}

/** The stage, in words on the admin tag's cream. */
export function StageTag({ item }: { item: ContentItem }) {
  return (
    <span data-content-stage={item.stage} className={adminTagClass}>
      {STAGE_LABELS[item.stage]}
    </span>
  );
}

/** What the server said, or `fallback`. */
export function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status !== 500 && err.message) return err.message;
  return fallback;
}

/** A button that copies `text`, then says it did (or couldn't). */
export function CopyButton({ text, label, done = "Copied", className = "" }: { text: string; label: string; done?: string; className?: string }) {
  const [state, setState] = useState<{ text: string; ok: boolean } | null>(null);
  const shown = state && state.text === text ? state : null;
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState({ text, ok: true });
    } catch {
      setState({ text, ok: false });
    }
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className}`.trim()}>
      <button type="button" onClick={copy} disabled={!text} className={`${adminTextButtonClass} disabled:cursor-not-allowed disabled:no-underline disabled:text-muted`}>
        {label}
      </button>
      <span role="status" className={`${T.bodyS} text-muted`}>
        {shown && (shown.ok ? done : "Couldn’t copy. Select it and copy instead.")}
      </span>
    </span>
  );
}
