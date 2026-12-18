"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { HOME_CATEGORIES } from "@/components/home/CategoryRow";
import LocationPicker from "@/components/search/LocationPicker";
import SearchSuggestions, { suggestionOptionId } from "@/components/search/SearchSuggestions";
import { searchSuggestionGroups, type SearchSuggestion } from "@/lib/search-suggestions";
import type { SheltuhEvent } from "@/lib/types";

/** Whether a popover is showing; false where the selector isn't supported (jsdom, old browsers). */
function isPopoverOpen(element: HTMLElement): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

function SearchIcon({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/**
 * Where the bar is inline (`lg`, or `xl` in the header) and below it, where it's the one control that opens the
 * search sheet. Whole class names, for Tailwind.
 *
 * `page` (/search, Nearby): from lg one row, "Search events" | Where | an orange Search, radius 8 with the 1.5px
 * black stroke on white, 8px inside, 48px targets. Below lg a full-width field opens the sheet.
 *
 * `header` (the site header, Latte's 1203 "Header search" component): from xl (1280px) one compact white row, 44px
 * tall, radius 8 with no stroke, 4px inside (16px on the left): the search icon and "Search events", a 24px
 * divider, Where (the place alone) and a 36px orange square Search with the icon only (its name is still "Search").
 * It's pinned to Light in both themes (globals.css `[data-header-search] [data-search-bar]`). Below xl it's the
 * header's search button: a 40px white outline square at 1024–1279px, the bare icon in the phone bar, opening
 * the same search sheet.
 */
const LAYOUT = {
  page: {
    form: "relative w-full",
    trigger:
      "flex min-h-12 w-full items-center gap-2 rounded-control border-control border-foreground bg-card px-4 text-left text-base text-foreground lg:hidden",
    sheet: "lg:contents",
    sheetHead: "lg:hidden",
    bar: "flex flex-col gap-4 text-foreground lg:flex-row lg:items-center lg:gap-2 lg:rounded-control lg:border-control lg:border-foreground lg:bg-card lg:p-2",
    field: "relative flex items-center lg:min-w-0 lg:flex-1",
    fieldIcon: "pointer-events-none absolute left-4 size-5 lg:static lg:ml-2 lg:shrink-0",
    input: "lg:border-0 lg:bg-transparent lg:px-2 lg:py-0 lg:focus-visible:-outline-offset-2!",
    divider: "hidden h-8 w-px shrink-0 bg-surface-border lg:block",
    submit: "btn btn-signal btn-lg w-full shrink-0 gap-2 lg:min-h-12 lg:w-auto lg:px-4 lg:focus-visible:-outline-offset-2!",
    submitWord: "",
    wide: "(width >= 64rem)",
  },
  header: {
    form: "relative flex w-full justify-end xl:block xl:max-w-140",
    trigger:
      "flex h-12 w-11 shrink-0 items-center justify-center rounded-control text-foreground lg:size-11 lg-fine:size-10 lg:border-control lg:border-foreground xl:hidden",
    sheet: "xl:contents",
    sheetHead: "xl:hidden",
    bar: "flex flex-col gap-4 text-foreground xl:h-11 xl:flex-row xl:items-center xl:gap-0 xl:rounded-control xl:bg-card xl:py-1 xl:pr-1 xl:pl-4",
    field: "relative flex items-center xl:min-w-0 xl:flex-1 xl:gap-2",
    fieldIcon: "pointer-events-none absolute left-4 size-5 xl:static xl:shrink-0",
    input: "xl:h-9 xl:border-0 xl:bg-transparent xl:px-0 xl:py-0 xl:focus-visible:-outline-offset-2!",
    divider: "hidden h-6 w-px shrink-0 bg-surface-border xl:block",
    submit: "btn btn-signal btn-lg w-full shrink-0 gap-2 xl:size-9 xl:min-h-9 xl:p-0 xl:focus-visible:-outline-offset-2!",
    submitWord: "xl:sr-only",
    wide: "(width >= 80rem)",
  },
} as const;

/**
 * Site search, one bar (the rules' Search board: "Search once … One bar, one location menu"), as
 * a plain GET form to /search?q=…&near=… that works without JS. In the site header (`inHeader`, every page but
 * /search and Nearby, which have their own; Latte's 1203 homepage frames), on /search and on Nearby. When is deferred: /search reads only `q` and
 * `near`. The search landmark and its field are both named "Search events", the words it shows
 * (WCAG 2.5.3); the field is 16px, so iOS doesn't zoom.
 *
 * From `lg` (the rules' desktop; Round 2 §1.2 moved it from `md`): one row, "Search events" |
 * Where | an orange Search, radius 8 with the 1.5px black stroke on white, 8px inside, 48px
 * targets; focus rings inside the bar are drawn inset so they don't cross its stroke.
 *
 * Below `lg` (the rules' Layout board, phones and tablets): one field that opens a full-screen
 * search sheet, a native popover (so it opens before hydration; Escape closes it and focus returns
 * to the field). The sheet holds the same form: the words, Where and Search, stacked and full
 * width, and Where opens the location list as a bottom sheet inside it. Tabbing out closes it. The
 * same element is the inline bar from `lg` (`lg:contents`), so there's one set of fields.
 *
 * The Where segment and its location menu are components/search/LocationPicker.tsx; the place it
 * sets is the one remembered suburb every page uses.
 *
 * Suggestions (the owner's "suggest events to search up", Nov 2026): while the field has focus and
 * is empty, a list opens under it (components/search/SearchSuggestions.tsx): the categories, each
 * opening /events filtered to it, and, where the page passes them (the home's loaded events), a
 * few events coming up, each opening its page. The field is a combobox (WAI-ARIA APG): Down and Up
 * move through the options (aria-activedescendant; focus stays in the field), Enter opens the one
 * chosen (with none chosen it searches, as before), Escape closes the list (and, in the sheet, a
 * second Escape closes the sheet), and so do typing, a click outside and tabbing away. Picking is
 * a page load, as the search itself is.
 */
export default function SearchBar({
  defaultValue = "",
  near,
  appliedNear,
  autoFocus = false,
  suggestedEvents,
  inHeader = false,
}: {
  defaultValue?: string;
  /** /search passes its `near` when the address has one, so the bar mirrors it; otherwise the remembered suburb is used. */
  near?: string;
  /**
   * /search only: the suburb its results are ordered by ("" for none). The bar then says
   * "Press Search to update results" while its location differs from it.
   */
  appliedNear?: string;
  autoFocus?: boolean;
  /** Events the page has already loaded (upcoming, in its order) to suggest under the empty field, with the time they were loaded at. */
  suggestedEvents?: { events: readonly SheltuhEvent[]; now: Date };
  /** The site header's compact search (LAYOUT.header): inline from xl, the header's search button below it. */
  inHeader?: boolean;
}) {
  const layout = LAYOUT[inHeader ? "header" : "page"];
  // Unique per instance: the page can hold more than one bar.
  const inputId = useId();
  const sheetId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [empty, setEmpty] = useState(defaultValue === "");
  // Escape closed the list: it stays closed until the field is typed in or focused again.
  const [dismissed, setDismissed] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const groups = useMemo(() => searchSuggestionGroups(HOME_CATEGORIES, suggestedEvents), [suggestedEvents]);
  const options = groups.flatMap((group) => group.options);
  const suggesting = focused && empty && !dismissed;
  const active = suggesting ? (options.find((option) => option.key === activeKey) ?? null) : null;

  function pick(option: SearchSuggestion) {
    setActiveKey(null);
    window.location.assign(option.href);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!empty || options.length === 0) return;
      event.preventDefault();
      const down = event.key === "ArrowDown";
      const at = active ? options.indexOf(active) : -1;
      const next = !suggesting || at < 0 ? (down ? 0 : options.length - 1) : (at + (down ? 1 : -1) + options.length) % options.length;
      setDismissed(false);
      setActiveKey(options[next].key);
    } else if (event.key === "Enter") {
      if (!active) return;
      // Opens the suggestion instead of sending the empty search.
      event.preventDefault();
      pick(active);
    } else if (event.key === "Escape") {
      if (!suggesting) return;
      // Closes the list only: the sheet (a popover) stays open for a second Escape.
      event.preventDefault();
      setDismissed(true);
      setActiveKey(null);
    }
  }

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    function handleToggle(event: Event) {
      const open = (event as ToggleEvent).newState === "open";
      setSheetOpen(open);
      if (open) sheet?.querySelector<HTMLInputElement>("input[name='q']")?.focus();
    }
    // Tabbing out of the sheet closes it, so focus never lands on the page hidden behind it. That
    // includes Shift+Tab back to the field that opened it (a popover's contents follow its invoker
    // in the tab order): that field is under the sheet too. Not when focus goes to an ancestor (a
    // press on the sheet's text focuses <main tabIndex={-1}>), or nowhere.
    function handleFocusOut(event: FocusEvent) {
      const next = event.relatedTarget;
      if (!sheet || !isPopoverOpen(sheet) || !(next instanceof Node)) return;
      if (sheet.contains(next) || next.contains(sheet)) return;
      sheet.hidePopover?.();
    }
    // Widened past `lg` while open: the sheet is the inline bar there.
    const wide = typeof window.matchMedia === "function" ? window.matchMedia(layout.wide) : null;
    function handleWide() {
      if (wide?.matches && sheet && isPopoverOpen(sheet)) sheet.hidePopover?.();
    }
    sheet.addEventListener("toggle", handleToggle);
    sheet.addEventListener("focusout", handleFocusOut);
    wide?.addEventListener?.("change", handleWide);
    // Tapped open before hydration: the toggle event fired before this listener.
    if (isPopoverOpen(sheet)) setSheetOpen(true);
    return () => {
      sheet.removeEventListener("toggle", handleToggle);
      sheet.removeEventListener("focusout", handleFocusOut);
      wide?.removeEventListener?.("change", handleWide);
    };
  }, [layout.wide]);

  return (
    <form
      action="/search"
      method="get"
      role="search"
      aria-label="Search events"
      data-header-search={inHeader ? "" : undefined}
      className={layout.form}
    >
      <label htmlFor={inputId} className="sr-only">
        Search events
      </label>
      {/* Below lg (xl in the header): the one control that opens the sheet. */}
      {inHeader ? (
        <button type="button" popoverTarget={sheetId} data-search-trigger="" aria-label="Search events" className={layout.trigger}>
          <SearchIcon className="size-6" />
        </button>
      ) : (
        <button
          type="button"
          popoverTarget={sheetId}
          data-search-trigger=""
          // Its words are its name: "Search events", or the query after it.
          aria-label={defaultValue ? `Search events: ${defaultValue}` : undefined}
          className={layout.trigger}
        >
          <SearchIcon className="size-5 shrink-0" />
          {defaultValue ? (
            <span className="truncate">{defaultValue}</span>
          ) : (
            // The phone's field shows the placeholder's words: Medium, as a placeholder is (globals.css).
            <span className="font-medium text-muted">Search events</span>
          )}
        </button>
      )}
      <div
        id={sheetId}
        ref={sheetRef}
        popover="auto"
        // A dialog only while it's the open sheet; from md the same element is the inline bar.
        role={sheetOpen ? "dialog" : undefined}
        aria-label={sheetOpen ? "Search events" : undefined}
        data-search-sheet=""
        // In the black header, the sheet is back on the page's theme (it isn't part of the bar's ink).
        data-surface={inHeader ? "page" : undefined}
        className={`m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto border-0 bg-background p-4 pt-[calc(1rem+env(safe-area-inset-top))] text-foreground ${layout.sheet}`}
      >
        <div className={`mb-4 flex justify-end ${layout.sheetHead}`}>
          <button
            type="button"
            popoverTarget={sheetId}
            popoverTargetAction="hide"
            aria-label="Close"
            className="flex size-12 items-center justify-center rounded-control"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-6">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div data-search-bar="" className={layout.bar}>
          <div className={layout.field}>
            <SearchIcon className={layout.fieldIcon} />
            <input
              id={inputId}
              type="search"
              name="q"
              role="combobox"
              aria-autocomplete="none"
              aria-expanded={suggesting}
              aria-controls={listId}
              aria-activedescendant={active ? suggestionOptionId(listId, active) : undefined}
              defaultValue={defaultValue}
              autoFocus={autoFocus}
              maxLength={100}
              placeholder="Search events"
              autoComplete="off"
              enterKeyHint="search"
              onFocus={() => {
                setFocused(true);
                setDismissed(false);
              }}
              onBlur={() => {
                setFocused(false);
                setActiveKey(null);
              }}
              onChange={(event) => {
                setEmpty(event.target.value === "");
                setDismissed(false);
                setActiveKey(null);
              }}
              onKeyDown={handleKeyDown}
              className={`h-12 w-full min-w-0 pr-4 pl-12 text-base text-ellipsis text-foreground placeholder:text-muted ${layout.input}`}
            />
          </div>
          <span aria-hidden="true" className={layout.divider} />
          <LocationPicker near={near} appliedNear={appliedNear} inHeader={inHeader} />
          <button type="submit" data-search-submit="" className={layout.submit}>
            <SearchIcon className="size-5" />
            <span className={layout.submitWord || undefined}>Search</span>
          </button>
          <SearchSuggestions
            id={listId}
            open={suggesting}
            groups={groups}
            activeKey={active?.key ?? null}
            onActivate={setActiveKey}
            onPick={pick}
            floatFrom={inHeader ? "xl" : "lg"}
          />
        </div>
      </div>
    </form>
  );
}
