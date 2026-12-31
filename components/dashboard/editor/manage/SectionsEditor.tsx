"use client";

import { FORM_HINT, FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";
import {
  CUSTOM_SECTION_BODY_MAX_LENGTH,
  CUSTOM_SECTION_TITLE_MAX_LENGTH,
  EVENT_LINK_LABEL_MAX_LENGTH,
  EVENT_LINKS_MAX,
  EVENT_SECTION_MAX_OF_TYPE,
  EVENT_SECTIONS_MAX,
  LINEUP_DETAIL_MAX_LENGTH,
  LINEUP_MAX,
  LINEUP_NAME_MAX_LENGTH,
  playlistProviderName,
  type EventSection,
  type EventSectionInput,
  type EventSectionType,
} from "@/lib/event-sections";

/**
 * The Manage event page's sections (lib/event-sections.ts; Latte's FINAL frame 807:11475: "+ Link", "+ Lineup" and
 * "+ Playlist" by Show more, "More to say? + New section" under the description). Each section, once added, is a
 * row that opens its editor in a panel. The rows as typed are kept here (with ids for React), sent as typed with the
 * save, and checked by validateEventSections (the API's rules) first.
 */

let nextId = 0;
const newId = () => `section-${++nextId}`;

export type LinkDraft = { id: string; label: string; url: string };
export type LineupDraft = { id: string; name: string; detail: string };

export type SectionDraft =
  | { id: string; type: "links"; items: LinkDraft[] }
  | { id: string; type: "lineup"; items: LineupDraft[] }
  | { id: string; type: "playlist"; url: string }
  | { id: string; type: "custom"; title: string; body: string };

export function emptySection(type: EventSectionType): SectionDraft {
  switch (type) {
    case "links":
      return { id: newId(), type, items: [{ id: newId(), label: "", url: "" }] };
    case "lineup":
      return { id: newId(), type, items: [{ id: newId(), name: "", detail: "" }] };
    case "playlist":
      return { id: newId(), type, url: "" };
    case "custom":
      return { id: newId(), type, title: "", body: "" };
  }
}

/** The saved sections, as rows to edit. */
export function sectionDrafts(saved: readonly EventSection[] | null | undefined): SectionDraft[] {
  return (saved ?? []).map((section): SectionDraft => {
    switch (section.type) {
      case "links":
        return { id: newId(), type: "links", items: section.items.map((item) => ({ id: newId(), label: item.label, url: item.url })) };
      case "lineup":
        return {
          id: newId(),
          type: "lineup",
          items: section.items.map((item) => ({ id: newId(), name: item.name, detail: item.detail ?? "" })),
        };
      case "playlist":
        return { id: newId(), type: "playlist", url: section.url };
      case "custom":
        return { id: newId(), type: "custom", title: section.title, body: section.body };
    }
  });
}

/** The rows as the API takes them (blank rows included: it drops them, and its positions are then the ones shown). */
export function sectionInputs(drafts: readonly SectionDraft[]): EventSectionInput[] {
  return drafts.map((draft): EventSectionInput => {
    switch (draft.type) {
      case "links":
        return { type: "links", items: draft.items.map(({ label, url }) => ({ label, url })) };
      case "lineup":
        return { type: "lineup", items: draft.items.map(({ name, detail }) => ({ name, detail })) };
      case "playlist":
        return { type: "playlist", url: draft.url };
      case "custom":
        return { type: "custom", title: draft.title, body: draft.body };
    }
  });
}

/** Whether another section of this type can be added (one each, three of the organiser's own, six in all). */
export function canAddSection(drafts: readonly SectionDraft[], type: EventSectionType): boolean {
  return drafts.length < EVENT_SECTIONS_MAX && drafts.filter((d) => d.type === type).length < EVENT_SECTION_MAX_OF_TYPE[type];
}

/** The section's panel name (EditorPanel: `panel-section-…`). */
export function sectionPanelName(draft: SectionDraft): `section-${string}` {
  return `section-${draft.id}`;
}

/** The id of a section's input: `section-2-items-1-url`, `section-0-title` (positions as on screen, from 0). */
export function sectionInputId(index: number, part: string, row?: number): string {
  return row === undefined ? `section-${index}-${part}` : `section-${index}-items-${row}-${part}`;
}

/** The input an API or validateEventSections error path names (`sections[0].items[1].url` → its id), or null for the list. */
export function sectionInputIdForPath(path: string): { index: number; id: string } | null {
  const item = /^sections\[(\d+)\]\.items\[(\d+)\]\.(\w+)$/.exec(path);
  if (item) return { index: Number(item[1]), id: sectionInputId(Number(item[1]), item[3], Number(item[2])) };
  const part = /^sections\[(\d+)\]\.(\w+)$/.exec(path);
  if (part) return { index: Number(part[1]), id: sectionInputId(Number(part[1]), part[2]) };
  const whole = /^sections\[(\d+)\]$/.exec(path);
  if (whole) return { index: Number(whole[1]), id: `section-${whole[1]}-error` };
  return null;
}

/** The section's row on the page: its name and what's in it ("Links · 3", "Lineup · 5 names", "Playlist · Spotify"). */
export function sectionSummary(draft: SectionDraft): { name: string; text: string; empty: boolean } {
  switch (draft.type) {
    case "links": {
      const n = draft.items.filter((item) => item.label.trim() || item.url.trim()).length;
      return { name: "Links", text: n ? `Links · ${n}` : "Links", empty: n === 0 };
    }
    case "lineup": {
      const n = draft.items.filter((item) => item.name.trim()).length;
      return { name: "Lineup", text: n ? `Lineup · ${n} ${n === 1 ? "name" : "names"}` : "Lineup", empty: n === 0 };
    }
    case "playlist": {
      const site = draft.url.trim() ? playlistProviderName(draft.url.trim()) : null;
      return { name: "Playlist", text: site ? `Playlist · ${site}` : "Playlist", empty: !draft.url.trim() };
    }
    case "custom":
      return { name: "Section", text: draft.title.trim() || "New section", empty: !draft.title.trim() && !draft.body.trim() };
  }
}

const INPUT = `${FORM_INPUT} min-h-11`;
const REMOVE = "inline-flex min-h-11 items-center text-sm text-danger underline underline-offset-2";
const ADD = "btn btn-outline min-h-11 w-fit";

function Field({
  id,
  label,
  value,
  onChange,
  error,
  placeholder,
  type = "text",
  multiline = false,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  type?: "text" | "url";
  multiline?: boolean;
  hint?: string;
}) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const described = [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className={FORM_LABEL}>
        {label}
      </label>
      {multiline ? (
        <textarea
          id={id}
          rows={6}
          value={value}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          onChange={(e) => onChange(e.target.value)}
          className={`${INPUT} field-sizing-content min-h-36 resize-y`}
        />
      ) : (
        <input
          id={id}
          type={type}
          inputMode={type === "url" ? "url" : undefined}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          onChange={(e) => onChange(e.target.value)}
          className={INPUT}
        />
      )}
      {hint && (
        <p id={hintId} className={FORM_HINT}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A section's fields, in its panel: the links (label and web address, up to 5), the lineup (name and an optional
 * detail, up to 30), the playlist's link, or the organiser's own title and text. `errors` are keyed by the API's
 * paths (`sections[0].items[1].url`). Remove section takes it off the page (on the next save).
 */
export function SectionFields({
  draft,
  index,
  errors,
  onChange,
  onRemove,
}: {
  draft: SectionDraft;
  index: number;
  errors: Record<string, string>;
  onChange: (next: SectionDraft) => void;
  onRemove: () => void;
}) {
  const at = `sections[${index}]`;
  const sectionError = errors[at];
  const body = (() => {
    switch (draft.type) {
      case "links":
        return (
          <>
            <p className={FORM_HINT}>Your website, socials or anything else worth a look. Up to {EVENT_LINKS_MAX}.</p>
            {draft.items.map((item, row) => (
              <div key={item.id} role="group" aria-labelledby={`${sectionInputId(index, "row", row)}`} className="flex flex-col gap-2 border-t border-surface-border pt-3">
                <div className="flex items-center justify-between gap-3">
                  <p id={sectionInputId(index, "row", row)} className={FORM_LABEL}>
                    Link {row + 1}
                  </p>
                  <button
                    type="button"
                    aria-label={`Remove link ${row + 1}`}
                    onClick={() => onChange({ ...draft, items: draft.items.filter((other) => other.id !== item.id) })}
                    className={REMOVE}
                  >
                    Remove
                  </button>
                </div>
                <Field
                  id={sectionInputId(index, "label", row)}
                  label="Label"
                  placeholder="Instagram"
                  value={item.label}
                  error={errors[`${at}.items[${row}].label`]}
                  hint={`Up to ${EVENT_LINK_LABEL_MAX_LENGTH} characters.`}
                  onChange={(label) => onChange({ ...draft, items: draft.items.map((other) => (other.id === item.id ? { ...other, label } : other)) })}
                />
                <Field
                  id={sectionInputId(index, "url", row)}
                  label="Web address"
                  type="url"
                  placeholder="https://"
                  value={item.url}
                  error={errors[`${at}.items[${row}].url`]}
                  onChange={(url) => onChange({ ...draft, items: draft.items.map((other) => (other.id === item.id ? { ...other, url } : other)) })}
                />
              </div>
            ))}
            {draft.items.length < EVENT_LINKS_MAX && (
              <button
                type="button"
                onClick={() => onChange({ ...draft, items: [...draft.items, { id: newId(), label: "", url: "" }] })}
                className={ADD}
              >
                Add a link
              </button>
            )}
          </>
        );
      case "lineup":
        return (
          <>
            <p className={FORM_HINT}>Who&rsquo;s playing or appearing, in order. Up to {LINEUP_MAX}.</p>
            {draft.items.map((item, row) => (
              <div key={item.id} role="group" aria-labelledby={sectionInputId(index, "row", row)} className="flex flex-col gap-2 border-t border-surface-border pt-3">
                <div className="flex items-center justify-between gap-3">
                  <p id={sectionInputId(index, "row", row)} className={FORM_LABEL}>
                    Name {row + 1}
                  </p>
                  <button
                    type="button"
                    aria-label={`Remove name ${row + 1}`}
                    onClick={() => onChange({ ...draft, items: draft.items.filter((other) => other.id !== item.id) })}
                    className={REMOVE}
                  >
                    Remove
                  </button>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Field
                    id={sectionInputId(index, "name", row)}
                    label="Name"
                    value={item.name}
                    error={errors[`${at}.items[${row}].name`]}
                    hint={`Up to ${LINEUP_NAME_MAX_LENGTH} characters.`}
                    onChange={(name) => onChange({ ...draft, items: draft.items.map((other) => (other.id === item.id ? { ...other, name } : other)) })}
                  />
                  <Field
                    id={sectionInputId(index, "detail", row)}
                    label="Detail (optional)"
                    placeholder="DJ set"
                    value={item.detail}
                    error={errors[`${at}.items[${row}].detail`]}
                    hint={`Up to ${LINEUP_DETAIL_MAX_LENGTH} characters.`}
                    onChange={(detail) => onChange({ ...draft, items: draft.items.map((other) => (other.id === item.id ? { ...other, detail } : other)) })}
                  />
                </div>
              </div>
            ))}
            {draft.items.length < LINEUP_MAX && (
              <button
                type="button"
                onClick={() => onChange({ ...draft, items: [...draft.items, { id: newId(), name: "", detail: "" }] })}
                className={ADD}
              >
                Add a name
              </button>
            )}
          </>
        );
      case "playlist":
        return (
          <Field
            id={sectionInputId(index, "url")}
            label="Playlist link"
            type="url"
            placeholder="https://open.spotify.com/…"
            value={draft.url}
            error={errors[`${at}.url`]}
            hint="Spotify, Apple Music, SoundCloud or YouTube. Your event page links to it."
            onChange={(url) => onChange({ ...draft, url })}
          />
        );
      case "custom":
        return (
          <>
            <Field
              id={sectionInputId(index, "title")}
              label="Title"
              placeholder="Getting here"
              value={draft.title}
              error={errors[`${at}.title`]}
              hint={`Up to ${CUSTOM_SECTION_TITLE_MAX_LENGTH} characters.`}
              onChange={(title) => onChange({ ...draft, title })}
            />
            <Field
              id={sectionInputId(index, "body")}
              label="Text"
              multiline
              value={draft.body}
              error={errors[`${at}.body`]}
              hint={`Up to ${CUSTOM_SECTION_BODY_MAX_LENGTH.toLocaleString("en-AU")} characters. Put links in a Links section.`}
              onChange={(body) => onChange({ ...draft, body })}
            />
          </>
        );
    }
  })();
  return (
    <div data-section-fields={draft.type} className="flex flex-col gap-4">
      {sectionError && (
        <p id={`section-${index}-error`} tabIndex={-1} className="text-sm text-danger">
          {sectionError}
        </p>
      )}
      {body}
      <div className="border-t border-surface-border pt-4">
        <button type="button" onClick={onRemove} className={REMOVE}>
          Remove this section
        </button>
      </div>
    </div>
  );
}
