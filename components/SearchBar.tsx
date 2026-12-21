"use client";

import { useEffect, useId, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent, type MouseEvent } from "react";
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

/** The phone bar's search icon, as "Icon/Search" in "Header / Mobile" (769:12534) draws it: a 14px ring and a
 * handle set apart from it, 2px strokes. */
function HeaderSearchIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-6">
      <circle cx="10" cy="10" r="6" />
      <path d="m15 17 3.5 4.5" />
    </svg>
  );
}

/**
 * Where the bar is inline (`lg`) and below it, where it's the one control that opens the search sheet. Whole class
 * names, for Tailwind.
 *
 * `page` (/search, Nearby): from lg one row, "Search events" | Where | an orange Search, radius 8 with the 1.5px
 * black stroke on white, 8px inside, 48px targets. Below lg a full-width field opens the sheet.
 *
 * `header` (the site header): below lg the phone bar's bare search icon ("Header / Mobile" 769:12534), opening the
 * search sheet. From lg the same icon, which grows into the 1203 frames' "Header search" bar (953:7388): one compact
 * white row, 44px tall and at most 560px wide, radius 8 with no stroke, 4px inside (16px on the left): the search icon
 * and "Search events", a 24px divider, Where (the place alone) and a 36px orange square Search with the icon only (its
 * name is still "Search"). Pinned to Light in both themes, placed and animated by globals.css
 * (`[data-header-search] [data-search-bar]`).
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
    form: "relative flex w-full justify-end",
    trigger: "flex h-12 w-11 shrink-0 items-center justify-center rounded-control text-foreground lg:size-11 lg-fine:size-10 lg:hover:bg-hover",
    sheet: "lg:static lg:contents",
    sheetHead: "lg:hidden",
    bar: "flex flex-col gap-4 text-foreground lg:h-11 lg:flex-row lg:items-center lg:gap-0 lg:rounded-control lg:bg-card lg:py-1 lg:pr-1 lg:pl-4",
    field: "relative flex items-center lg:min-w-0 lg:flex-1 lg:gap-2",
    fieldIcon: "pointer-events-none absolute left-4 size-5 lg:static lg:shrink-0 lg:text-muted",
    // Body/M (16 Regular, -0.75%) with a Regular placeholder in text/secondary, as 953:7388 draws it. Its focus ring
    // is the whole bar's (globals.css).
    input: "lg:h-9 lg:border-0 lg:bg-transparent lg:px-0 lg:py-0 lg:tracking-[-0.0075em] lg:placeholder:font-normal",
    divider: "hidden h-6 w-px shrink-0 bg-surface-border lg:block",
    submit: "btn btn-signal btn-lg w-full shrink-0 gap-2 lg:size-9 lg:min-h-9 lg:p-0 lg:focus-visible:-outline-offset-2!",
    submitWord: "lg:sr-only",
    wide: "(width >= 64rem)",
  },
} as const;

/** The header bar's width at most: the 1203 frames' 560px "Header search". */
const HEADER_BAR_WIDTH = 560;
/** Room kept between the wordmark and the header bar, where the bar has to cover the places to fit. */
const HEADER_BAR_GAP = 24;

/**
 * Where the header bar sits, in its form's coordinates: centred in the room between the places and the account area
 * when 560px fit there (the 1203 frames), otherwise as wide as it can be up to 560px, from the icon's right edge
 * leftwards over the places (hidden meanwhile, `data-overlay`), stopping short of the wordmark. And where it grows
 * from: the icon button.
 */
function placeHeaderBar(form: HTMLElement, toggle: HTMLElement) {
  const box = form.getBoundingClientRect();
  const icon = toggle.getBoundingClientRect();
  const logo = form.closest("[data-header-row]")?.querySelector("a")?.getBoundingClientRect();
  const minLeft = (logo ? logo.right + HEADER_BAR_GAP : HEADER_BAR_GAP) - box.left;
  let left: number;
  let width: number;
  if (box.width >= HEADER_BAR_WIDTH) {
    width = HEADER_BAR_WIDTH;
    left = (box.width - HEADER_BAR_WIDTH) / 2;
  } else {
    width = Math.max(icon.width, Math.min(HEADER_BAR_WIDTH, box.width - minLeft));
    left = box.width - width;
  }
  // Laid over the places: globals.css hides them while it's open, so no word shows half covered.
  form.toggleAttribute("data-overlay", box.width < HEADER_BAR_WIDTH);
  form.style.setProperty("--header-search-from-left", `${icon.left - box.left}px`);
  form.style.setProperty("--header-search-from-width", `${icon.width}px`);
  form.style.setProperty("--header-search-left", `${left}px`);
  form.style.setProperty("--header-search-width", `${width}px`);
}

/** Whether two boxes overlap. */
function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Site search, one bar (the rules' Search board: "Search once … One bar, one location menu"), as
 * a plain GET form to /search?q=…&near=… that works without JS. In the phone bar of the site header (`inHeader`,
 * every page but /search and Nearby, which have their own), on /search and on Nearby. When is deferred: /search reads only `q` and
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
  /** The phone bar's search icon (LAYOUT.header): always the sheet, never inline. */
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
  // The desktop header (from lg): whether the icon has grown into the bar, and whether the window is that wide.
  const formRef = useRef<HTMLFormElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [wide, setWide] = useState(false);
  // Set when the bar closes from Escape or the icon: focus goes back to the icon once it's showing again.
  const focusToggleOnClose = useRef(false);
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

  // The desktop header's bar: measured before it grows, so it grows from the icon; kept in place while the header's
  // width changes (a resize, the account area loading).
  useEffect(() => {
    const form = formRef.current;
    const toggle = toggleRef.current;
    if (!inHeader || !form || !toggle) return;
    const wideQuery = typeof window.matchMedia === "function" ? window.matchMedia(layout.wide) : null;
    const place = () => placeHeaderBar(form, toggle);
    function handleWide() {
      const isWide = wideQuery?.matches ?? false;
      setWide(isWide);
      if (!isWide) setExpanded(false);
      else place();
    }
    handleWide();
    // Clicked open before hydration on a wide screen: the icon opened the sheet (a popover), which is the bar here.
    const sheet = sheetRef.current;
    if (wideQuery?.matches && sheet && isPopoverOpen(sheet)) {
      sheet.hidePopover?.();
      setExpanded(true);
    }
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    observer?.observe(form);
    wideQuery?.addEventListener?.("change", handleWide);
    return () => {
      observer?.disconnect();
      wideQuery?.removeEventListener?.("change", handleWide);
    };
  }, [inHeader, layout.wide]);

  // Open: focus goes to the field. Closed by Escape or the icon: back to the icon.
  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus();
    } else if (focusToggleOnClose.current) {
      focusToggleOnClose.current = false;
      toggleRef.current?.focus();
    }
  }, [expanded]);

  // While open, a press anywhere outside the bar closes it, unless something is typed in it. If that leaves focus
  // nowhere (a press on the page's text), it goes back to the icon.
  useEffect(() => {
    if (!expanded) return;
    function handlePointerDown(event: PointerEvent) {
      const form = formRef.current;
      if (!form || !(event.target instanceof Node) || form.contains(event.target)) return;
      if (inputRef.current?.value) return;
      focusToggleOnClose.current = false;
      setExpanded(false);
      requestAnimationFrame(() => {
        if (document.activeElement === null || document.activeElement === document.body) toggleRef.current?.focus();
      });
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [expanded]);

  function collapse(returnFocus: boolean) {
    focusToggleOnClose.current = returnFocus;
    setExpanded(false);
  }

  // From lg the header's icon grows into the bar (and closes it again) instead of opening the sheet.
  function handleToggleClick(event: MouseEvent<HTMLButtonElement>) {
    if (!wide) return;
    event.preventDefault();
    if (expanded) {
      collapse(true);
      return;
    }
    const form = formRef.current;
    const toggle = toggleRef.current;
    if (form && toggle) placeHeaderBar(form, toggle);
    setExpanded(true);
  }

  // Escape closes the open bar, after it has closed the suggestions (the field's own handler takes that Escape) and
  // never from inside the location menu, which Escape closes on its own.
  function handleFormKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (!expanded || event.key !== "Escape" || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("[data-location-panel]")) return;
    event.preventDefault();
    collapse(true);
  }

  // Tabbing away closes the open bar when nothing is typed in it, or when focus lands on something it covers (the
  // places, where it's laid over them at 1024–1279px).
  function handleFormBlur(event: ReactFocusEvent<HTMLFormElement>) {
    if (!expanded) return;
    const next = event.relatedTarget;
    if (!(next instanceof Element) || event.currentTarget.contains(next)) return;
    const bar = barRef.current;
    const covered = bar ? overlaps(bar.getBoundingClientRect(), next.getBoundingClientRect()) : false;
    if (!inputRef.current?.value || covered) collapse(false);
  }

  return (
    <form
      ref={formRef}
      action="/search"
      method="get"
      role="search"
      aria-label="Search events"
      data-header-search={inHeader ? "" : undefined}
      data-expanded={inHeader && expanded ? "" : undefined}
      onKeyDown={inHeader ? handleFormKeyDown : undefined}
      onBlur={inHeader ? handleFormBlur : undefined}
      className={layout.form}
    >
      <label htmlFor={inputId} className="sr-only">
        Search events
      </label>
      {/* Below lg: the one control that opens the sheet. In the header from lg, the icon that grows into the bar
          (hidden while the bar is open, which covers it, so it isn't a stop for Tab). */}
      {inHeader ? (
        <button
          ref={toggleRef}
          type="button"
          popoverTarget={sheetId}
          data-search-trigger=""
          aria-label="Search events"
          aria-expanded={wide ? expanded : undefined}
          aria-controls={wide ? sheetId : undefined}
          onClick={handleToggleClick}
          className={`${layout.trigger} ${expanded ? "lg:invisible" : ""}`.trim()}
        >
          <HeaderSearchIcon />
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
        <div ref={barRef} data-search-bar="" className={layout.bar}>
          <div className={layout.field}>
            <SearchIcon className={layout.fieldIcon} />
            <input
              ref={inputRef}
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
          />
        </div>
      </div>
    </form>
  );
}
