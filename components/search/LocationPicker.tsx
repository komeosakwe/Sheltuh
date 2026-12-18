"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  NEAR_MAX_LENGTH,
  clearStoredNear,
  readStoredNear,
  readStoredNearState,
  subscribeStoredNear,
  writeStoredNear,
} from "@/lib/near-storage";
// The suburb table loads only when someone opens the menu or asks for their location.
import { loadLocation, type LocationModule } from "@/lib/location-loader";
import { GEOLOCATION_OPTIONS, hasGeolocation } from "@/lib/geolocation";
import { currentInAppLocationHelp } from "@/lib/in-app-browser";
import { placeName } from "@/lib/place";
import type { StateCode } from "@/lib/time-zones";

const noSubscribe = () => () => {};
const serverEmpty = () => "";
const serverNull = () => null;
const serverFalse = () => false;

type PanelStatus = { tone: "info" | "danger"; text: string; link?: { label: string; href: string } } | null;

/** The rules' location menu: the popular places under "Suggested", with their states. */
const SUGGESTED: { name: string; state: StateCode }[] = [
  { name: "Melbourne", state: "VIC" },
  { name: "Sydney", state: "NSW" },
  { name: "Brisbane", state: "QLD" },
  { name: "Perth", state: "WA" },
];

/** The menu's width where it's a menu under the bar. */
const PANEL_WIDTH = 360;

/**
 * Below these widths the menu is a bottom sheet. Standalone (Nearby): the rules' `md` (768px). In the
 * search bar: `lg` (1024px), where the bar itself is the search sheet (components/SearchBar.tsx), so
 * Where's list is a bottom sheet inside it at every width the sheet is used, not a 360px menu
 * hanging under the sheet's Search button. In the header's search (`inHeader`), the bar is inline only from `xl`
 * (1280px), so the same holds below that.
 */
const SHEET_BELOW = { standalone: 768, bar: 1024, header: 1280 } as const;

/**
 * The menu as a bottom sheet (the rules' Overlays board): full width, radius 16 at the top, a drag
 * handle, 16px inside, over a 40% black scrim; per SHEET_BELOW. Whole class names, for Tailwind.
 */
const PANEL_SHEET = {
  standalone:
    "max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:m-0 max-md:max-h-4/5 max-md:w-full max-md:max-w-none max-md:rounded-b-none max-md:rounded-t-sheet max-md:border-x-0 max-md:border-b-0 max-md:p-4 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))] max-md:backdrop:bg-ink/40",
  bar: "max-lg:inset-x-0 max-lg:top-auto max-lg:bottom-0 max-lg:m-0 max-lg:max-h-4/5 max-lg:w-full max-lg:max-w-none max-lg:rounded-b-none max-lg:rounded-t-sheet max-lg:border-x-0 max-lg:border-b-0 max-lg:p-4 max-lg:pb-[calc(1rem+env(safe-area-inset-bottom))] max-lg:backdrop:bg-ink/40",
  header:
    "max-xl:inset-x-0 max-xl:top-auto max-xl:bottom-0 max-xl:m-0 max-xl:max-h-4/5 max-xl:w-full max-xl:max-w-none max-xl:rounded-b-none max-xl:rounded-t-sheet max-xl:border-x-0 max-xl:border-b-0 max-xl:p-4 max-xl:pb-[calc(1rem+env(safe-area-inset-bottom))] max-xl:backdrop:bg-ink/40",
} as const;
/** The sheet's handle and Close, shown only while it's a sheet. */
const SHEET_HEAD = { standalone: "md:hidden", bar: "lg:hidden", header: "xl:hidden" } as const;

/**
 * The Where segment's own classes once the bar is inline (from lg; from xl in the header). The header's (Latte's 1203
 * "Header search" component) is 36px inside the 44px bar, with the place alone in Body/M (the pin, the place and the
 * chevron, no "Where" over it; the button's name still says "Where").
 */
const SEGMENT = {
  bar: {
    button: "lg:w-auto lg:max-w-2/5 lg:border-transparent lg:px-3 lg:focus-visible:-outline-offset-2!",
    eyebrow: "eyebrow text-muted",
    label: "",
  },
  header: {
    button: "xl:min-h-9 xl:w-auto xl:max-w-2/5 xl:border-transparent xl:px-4 xl:focus-visible:-outline-offset-2!",
    eyebrow: "eyebrow text-muted xl:sr-only",
    label: "xl:text-base xl:leading-5 xl:font-normal",
  },
} as const;

/** A typed place the suburb table doesn't know (the venue form's words, components/dashboard/VenueSuburbField.tsx). */
const UNKNOWN_PLACE = "We couldn’t find that suburb or town. Check the spelling, or add its state (“Richmond, NSW”).";

/** Same suburb, as typed: case and outer spaces aside. */
const sameNear = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const iconBox = "flex size-8 shrink-0 items-center justify-center rounded-control bg-surface";
/** A menu row (the rules' Overlays board): 48px, a muted fill on hover, never orange. */
const rowClass =
  "flex min-h-12 w-full items-center gap-3 rounded-control px-2 text-left text-sm leading-5 font-semibold hover:bg-surface";

function Icon({ children, className = "size-4" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

const PIN = (
  <>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </>
);

/**
 * The search bar's Where segment (components/SearchBar.tsx): a mono "WHERE" over the chosen
 * place, white, cream on hover, cream with the black stroke while open (the rules' Search board;
 * no orange focus ring). It opens the location menu, under the bar: "Use my location" and "All of
 * Australia", a typed suburb, then Recent (the remembered suburb) and Suggested (Melbourne,
 * Sydney, Brisbane, Perth). Radius 8, the 1.5px stroke, 48px rows, no shadow. Below lg (in the
 * search sheet) Where is a full-width field and the menu is a bottom sheet: radius 16 at the top,
 * a drag handle and Close, over a scrim (the rules' Overlays board). Standalone (Nearby), the menu
 * is a bottom sheet below md only.
 *
 * One location, set once and used everywhere: choosing a place (or Use my location) remembers it
 * in this browser at once (lib/near-storage.ts), so the next page, the home and Nearby all start
 * from it; All of Australia forgets it. A typed suburb is remembered when the search is sent.
 * Nothing submits by itself (WCAG 3.2.2): the visitor presses Search.
 *
 * Privacy (docs/architecture.md, "Location"): the browser's position is asked for only when "Use
 * my location" is pressed, never on load; it's turned into the suburb it's in (anywhere in
 * Australia, from the ABS table in lib/localities.ts) here and dropped. Only the suburb's name
 * (and its state) is kept (localStorage, `{suburb, state}`) and the name submitted
 * (`/search?near=`); coordinates never reach storage, the URL or the API.
 *
 * `near`: when the address has one (/search?near=…), the bar mirrors it; otherwise (undefined:
 * other pages, and /search without `near`) it starts from the remembered suburb, after the page
 * has mounted. An empty `near` is left out of the address, and searching with no location forgets
 * the remembered suburb, so the next /search doesn't bring it back.
 *
 * `appliedNear` (/search only): the suburb the results are ordered by ("" for none). While the
 * bar's location differs from it, a hint under the bar says to press Search.
 *
 * After "All of Australia" the segment says so rather than the "Your suburb" prompt, for this page
 * view only (storage holds a suburb or nothing), so after the next page load the prompt is back.
 *
 * `standalone` (Nearby, components/SceneMapFilterBar.tsx): not part of a search that's sent, so
 * Where is a bordered field at every width (its container sets the width), and Enter in the
 * suburb field sets the place there and then: a suburb the table knows is remembered (as a
 * choice is), an empty field is All of Australia, and anything else says it wasn't found. Closing
 * the menu without applying drops what was typed: Where shows the place in use.
 */
export default function LocationPicker({
  near,
  appliedNear,
  standalone = false,
  inHeader = false,
}: {
  near?: string;
  appliedNear?: string;
  standalone?: boolean;
  /** In the site header's search (components/SearchBar.tsx `inHeader`): the bar is inline from xl, not lg. */
  inHeader?: boolean;
}) {
  const popoverId = useId();
  const titleId = useId();
  const inputId = useId();
  const listId = useId();
  const statusId = useId();
  const recentId = useId();
  const suggestedId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const moduleRef = useRef<LocationModule | null>(null);
  // The same module, for rendering the suggestions once it has loaded.
  const [table, setTable] = useState<LocationModule | null>(null);
  const locatingRef = useRef(false);
  // Each location action (a place, Use my location, All of Australia, Enter) takes the next number:
  // an earlier one that's still loading doesn't set its place over a later one when it lands.
  const actionRef = useRef(0);

  const stored = useSyncExternalStore(subscribeStoredNear, readStoredNear, serverEmpty);
  const storedState = useSyncExternalStore(subscribeStoredNear, readStoredNearState, serverNull);
  const canLocate = useSyncExternalStore(noSubscribe, hasGeolocation, serverFalse);
  // What the visitor has typed or chosen here; until then, the address's or the remembered suburb.
  const [draft, setDraft] = useState<string | null>(null);
  const [anywhere, setAnywhere] = useState(false);
  // Standalone: whether the place applied here is All of Australia, for closing without applying.
  const [anywhereApplied, setAnywhereApplied] = useState(false);
  // What this picker last remembered itself (a choice, All of Australia, a sent search) and hasn't
  // seen arrive yet: its own write isn't a change from outside.
  const [ownWrite, setOwnWrite] = useState<string | null>(null);
  // The place in use changed from outside (Near me, another tab, the page's own place): Where
  // shows it, not an older draft.
  const [seen, setSeen] = useState({ stored, near });
  // Counts changes from outside: each one supersedes any lookup this picker still has pending.
  const [outsideChanges, setOutsideChanges] = useState(0);
  if (seen.stored !== stored || seen.near !== near) {
    setSeen({ stored, near });
    // This picker's own write is recognised once; a later identical value is someone else's.
    if (seen.stored !== stored) setOwnWrite(null);
    if (stored !== ownWrite || seen.near !== near) {
      setOutsideChanges((count) => count + 1);
      setDraft(null);
      if (stored || near) {
        setAnywhere(false);
        setAnywhereApplied(false);
      }
    }
  }
  // A place chosen elsewhere (another tab, Near me) wins: a pending Use my location or lookup here is
  // dropped rather than saved over it.
  useEffect(() => {
    if (outsideChanges > 0) actionRef.current += 1;
  }, [outsideChanges]);
  /** Remembers `suburb` (or forgets the place, for ""), noting that this picker did it. */
  function remember(suburb: string, state: StateCode | null) {
    setOwnWrite(suburb.trim().slice(0, NEAR_MAX_LENGTH));
    if (suburb) writeStoredNear(suburb, state);
    else clearStoredNear();
  }
  const value = draft ?? near ?? stored;
  const [open, setOpen] = useState(false);
  // Standalone (Nearby): nothing is sent later, so a suburb typed but not applied (Enter) goes when
  // the menu closes, and Where shows the place in use again rather than words that aren't.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open && standalone) {
      setDraft(null);
      setAnywhere(anywhereApplied);
    }
  }
  const [panelStatus, setPanelStatus] = useState<PanelStatus>(null);
  // Announced outside the menu, which has closed by the time it changes.
  const [announcement, setAnnouncement] = useState("");
  const [locating, setLocating] = useState(false);

  const label = value.trim();
  const shown = label || (anywhere ? "All of Australia" : "Your suburb");
  const outOfDate = appliedNear !== undefined && !sameNear(label, appliedNear);
  // Suburbs starting with what's typed (two letters or more), as "Suburb, STATE" (owner decision D4:
  // "Richmond, VIC" beside "Richmond, NSW"; each finds its own again); none until the table has loaded.
  const suggestions = table ? table.suggestLocalities(label).map((place) => placeName(place.name, place.state)) : [];
  /** The table's own name for a place ("Brisbane" is Brisbane City), once the table has loaded. */
  const tableName = (name: string) => table?.findLocality(name)?.name ?? name;
  const isCurrent = (name: string) => label !== "" && (sameNear(label, name) || sameNear(label, tableName(name)));
  const recent = stored.trim();
  const suggested = SUGGESTED.filter(
    (place) => !recent || !(sameNear(recent, place.name) || sameNear(recent, tableName(place.name))),
  );

  const mode = standalone ? "standalone" : inHeader ? "header" : "bar";
  const segment = SEGMENT[inHeader ? "header" : "bar"];

  // Where it's a menu, place it 360px wide under this segment, kept within the bar's edges. Below
  // SHEET_BELOW it's a bottom sheet (its classes), so any placement from a wider window is cleared.
  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;
    // The same test as the CSS (max-lg: / max-md: are `width < 64rem` / `48rem`, in rem so a larger default
    // font size moves them as it moves the CSS): a media query counts the vertical
    // scrollbar, clientWidth doesn't, so at 1024px with a scrollbar clientWidth alone would say "sheet"
    // while the CSS lays out the inline bar. clientWidth stays the fallback where matchMedia is missing.
    const isSheet = () =>
      typeof window.matchMedia === "function"
        ? window.matchMedia(`(width < ${SHEET_BELOW[mode] / 16}rem)`).matches
        : document.documentElement.clientWidth < SHEET_BELOW[mode];
    function place() {
      const button = buttonRef.current;
      const bar = button?.closest("[data-search-bar]");
      if (!popover || !button || !bar) return;
      if (isSheet()) {
        Object.assign(popover.style, { margin: "", top: "", left: "", right: "", bottom: "", width: "", maxHeight: "" });
        return;
      }
      const barBox = bar.getBoundingClientRect();
      const viewport = document.documentElement.clientWidth;
      const width = Math.min(PANEL_WIDTH, viewport - 16);
      const left = Math.max(barBox.left, Math.min(button.getBoundingClientRect().left, barBox.right - width));
      const top = barBox.bottom + 8;
      Object.assign(popover.style, {
        margin: "0",
        top: `${top}px`,
        left: `${left}px`,
        right: "auto",
        bottom: "auto",
        width: `${width}px`,
        maxHeight: `${Math.max(160, window.innerHeight - top - 8)}px`,
      });
    }
    // On opening: if the whole menu won't fit below the bar, scroll the page up by the
    // difference first (not past the bar, which stays below the sticky site header).
    function reveal() {
      const bar = buttonRef.current?.closest("[data-search-bar]");
      if (!popover || !bar) return;
      if (isSheet()) {
        place();
        return;
      }
      const barBox = bar.getBoundingClientRect();
      const siteHeader = document.querySelector("header");
      const headerBottom = siteHeader ? Math.max(0, siteHeader.getBoundingClientRect().bottom) : 0;
      const height = popover.scrollHeight + popover.offsetHeight - popover.clientHeight;
      const overflow = barBox.bottom + 8 + height + 8 - window.innerHeight;
      const by = Math.min(overflow, barBox.top - headerBottom - 8);
      if (by > 0) window.scrollBy({ top: by, behavior: "instant" });
      place();
    }
    function handleBeforeToggle(event: Event) {
      if ((event as ToggleEvent).newState === "open") place();
    }
    function handleToggle(event: Event) {
      const opened = (event as ToggleEvent).newState === "open";
      setOpen(opened);
      if (!opened) {
        window.removeEventListener("scroll", place);
        window.removeEventListener("resize", place);
        return;
      }
      // A message from an earlier opening is stale now; "Finding your location…" isn't.
      if (!locatingRef.current) setPanelStatus(null);
      reveal();
      window.addEventListener("scroll", place, { passive: true });
      window.addEventListener("resize", place);
      popover?.querySelector<HTMLElement>("[data-location-option], input")?.focus();
      loadLocation()
        .then((loaded) => {
          moduleRef.current = loaded;
          setTable(loaded);
        })
        // The suggestions are a convenience: typing still works without them.
        .catch(() => setTable(null));
    }
    // Tabbing out of the menu closes it, as clicking outside does (popover="auto").
    // Only when focus lands somewhere else. A press on the menu moves focus to the nearest
    // focusable element around it, an ancestor: <main tabIndex={-1}> (app/layout.tsx, the skip
    // link's target). That's a press on the menu's text anywhere, and in Safari and every iOS
    // browser (WebKit doesn't focus a pressed button or link) a press on its buttons and link
    // too: closing then hid the button before its click landed, so "Use my location"
    // did nothing on an iPhone. A press outside the menu is light dismiss's to close.
    function handleFocusOut(event: FocusEvent) {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !popover || next.contains(popover) || popover.contains(next)) return;
      if (buttonRef.current?.contains(next)) return;
      popover?.hidePopover?.();
    }
    // Escape closes this list only, and focus goes back to Where. Inside the phone's search sheet
    // (itself a popover) the browser would otherwise close both at once.
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      popover?.hidePopover?.();
      buttonRef.current?.focus();
    }
    popover.addEventListener("beforetoggle", handleBeforeToggle);
    popover.addEventListener("toggle", handleToggle);
    popover.addEventListener("focusout", handleFocusOut);
    popover.addEventListener("keydown", handleKeyDown);
    return () => {
      popover.removeEventListener("beforetoggle", handleBeforeToggle);
      popover.removeEventListener("toggle", handleToggle);
      popover.removeEventListener("focusout", handleFocusOut);
      popover.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [mode]);

  // On submit: leave an empty `near` out of the address (so /search?q=jazz stays clean) and
  // forget the remembered suburb; remember a suburb the table knows, by its own name, with its state.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    function handleFormData(event: FormDataEvent) {
      const raw = event.formData.get("near");
      const typed = typeof raw === "string" ? raw.trim() : "";
      if (!typed) {
        event.formData.delete("near");
        remember("", null);
        return;
      }
      event.formData.set("near", typed);
      const place = moduleRef.current?.findLocality(typed);
      if (place) remember(place.name, place.state);
    }
    form.addEventListener("formdata", handleFormData);
    return () => form.removeEventListener("formdata", handleFormData);
  }, []);

  function closeAndReturn(message: string) {
    popoverRef.current?.hidePopover?.();
    buttonRef.current?.focus();
    setAnnouncement(message);
  }

  /** A failed "Use my location": say why, and move to the suburb field (described by the message). */
  function failLocating(text: string, inAppBrowserCause = true) {
    // In an in-app browser (Instagram, Facebook…) location usually can't work: say so, and offer the
    // real browser. Not for a position that was read fine but isn't in Australia.
    const inApp = inAppBrowserCause ? currentInAppLocationHelp() : null;
    setPanelStatus(
      inApp ? { tone: "danger", text: inApp.text, link: inApp.link ?? undefined } : { tone: "danger", text },
    );
    inputRef.current?.focus();
  }

  function finishLocating() {
    locatingRef.current = false;
    setLocating(false);
  }

  /** Shows and remembers a suburb (the table's own name, and its state), and closes the menu. */
  function setPlace(suburb: string, state: StateCode | null) {
    setDraft(suburb);
    setAnywhere(false);
    setAnywhereApplied(false);
    remember(suburb, state);
    setPanelStatus(null);
    closeAndReturn(`Location set: ${placeName(suburb, state)}`);
  }

  /**
   * A Recent or Suggested place, stored by the table's own name and state ("Brisbane" is Brisbane
   * City): the table is loaded first if it hasn't yet. If it can't load, the name as shown.
   */
  function choose(name: string, state: StateCode | null) {
    const action = ++actionRef.current;
    loadLocation()
      .then((loaded) => {
        moduleRef.current = loaded;
        setTable(loaded);
        return loaded.findLocality(name);
      })
      .catch(() => null)
      .then((place) => {
        if (action === actionRef.current) setPlace(place?.name ?? name, place?.state ?? state);
      });
  }

  function locateMe() {
    const geolocation = typeof navigator === "undefined" ? undefined : navigator.geolocation;
    if (!geolocation || locatingRef.current) return;
    const action = ++actionRef.current;
    const current = () => action === actionRef.current;
    locatingRef.current = true;
    setLocating(true);
    setPanelStatus({ tone: "info", text: "Finding your location…" });
    setAnnouncement("");
    geolocation.getCurrentPosition(
      (position) => {
        // The position lives only in this callback: it's matched to a suburb, then dropped.
        const here = { lat: position.coords.latitude, lng: position.coords.longitude };
        loadLocation()
          .then((loaded) => {
            moduleRef.current = loaded;
            setTable(loaded);
            if (!current()) return;
            const result = loaded.nearestLocality(here);
            if (result.kind === "outside") {
              failLocating("We couldn’t match your location to an Australian suburb. Type your suburb instead.", false);
              return;
            }
            // Its name says the state when the suburb's name alone is another one's ("Richmond NSW").
            const { name: suburb, state } = result.locality;
            setPlace(suburb, state);
          })
          .catch(() => {
            if (current()) failLocating("Couldn’t find your location. Type your suburb instead.");
          })
          .finally(finishLocating);
      },
      (error) => {
        finishLocating();
        if (!current()) return;
        failLocating(
          error.code === error.PERMISSION_DENIED
            ? "Location is off for this site. Type your suburb instead."
            : "Couldn’t find your location. Type your suburb instead.",
        );
      },
      GEOLOCATION_OPTIONS,
    );
  }

  /** `standalone`: Enter in the suburb field applies what's typed (see above). */
  function applyTyped() {
    const typed = value.trim();
    if (!typed) {
      clearLocation();
      return;
    }
    const action = ++actionRef.current;
    loadLocation()
      .then((loaded) => {
        moduleRef.current = loaded;
        setTable(loaded);
        return loaded.findLocality(typed);
      })
      .catch(() => null)
      .then((place) => {
        if (action !== actionRef.current) return;
        if (place) {
          setPlace(place.name, place.state);
          return;
        }
        setPanelStatus({ tone: "danger", text: UNKNOWN_PLACE });
        inputRef.current?.focus();
      });
  }

  function clearLocation() {
    actionRef.current += 1;
    setDraft("");
    setAnywhere(true);
    setAnywhereApplied(true);
    remember("", null);
    setPanelStatus(null);
    closeAndReturn("Location cleared: all of Australia");
  }

  const danger = panelStatus?.tone === "danger";

  function placeRow(name: string, sub: string, state: StateCode | null) {
    const current = isCurrent(name);
    return (
      <button type="button" onClick={() => choose(name, state)} aria-current={current || undefined} className={rowClass}>
        <span className={iconBox}>
          <Icon>{PIN}</Icon>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{name}</span>
          <span className="block text-xs leading-4 font-normal text-muted">{sub}</span>
        </span>
        {current && (
          <Icon className="size-5 text-signal">
            <path d="m5 12 5 5 9-10" />
          </Icon>
        )}
      </button>
    );
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={popoverId}
        data-location-button=""
        data-open={open || undefined}
        // Its visible words, "Where" and the place, are its name (WCAG 2.5.3).
        aria-label={`Where: ${shown}`}
        // Below lg, in the search sheet: a full-width field with the stroke. From lg, a segment of the
        // bar (Round 2 §1.2); standalone (Nearby), the field at every width.
        className={`flex min-h-12 w-full min-w-0 shrink-0 items-center gap-2 rounded-control border-control border-foreground bg-card px-4 text-left hover:bg-hover data-open:border-foreground data-open:bg-hover ${
          standalone ? "lg:min-h-18 lg:px-6" : segment.button
        }`.trim()}
      >
        <Icon className="size-5">{PIN}</Icon>
        <span className="flex min-w-0 flex-1 flex-col">
          {/* Standalone (Nearby, the proposal): just the place; the name still says "Where". */}
          <span aria-hidden="true" className={standalone ? "sr-only" : segment.eyebrow}>
            Where
          </span>
          <span
            data-location-label=""
            className={`truncate text-sm leading-5 font-semibold ${standalone ? "lg:text-lg lg:leading-7" : segment.label} ${
              label || anywhere ? "text-foreground" : "font-normal text-muted"
            }`}
          >
            {shown}
          </span>
        </span>
        <Icon className={`size-4 motion-safe:transition-transform motion-safe:duration-200 ${open ? "rotate-180" : ""}`}>
          <path d="m6 9 6 6 6-6" />
        </Icon>
      </button>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      {appliedNear !== undefined && (
        // From lg, under the bar (the form is `relative`), in the space the page leaves below it; in the sheet, under
        // Where. Only SearchBar (/search) passes appliedNear, so this follows the bar's breakpoint, not Nearby's.
        <p aria-live="polite" data-near-hint="" className="text-sm leading-5 text-muted lg:absolute lg:top-full lg:left-4 lg:mt-2">
          {outOfDate ? "Press Search to update results." : ""}
        </p>
      )}

      <div
        id={popoverId}
        ref={popoverRef}
        popover="auto"
        role="dialog"
        aria-labelledby={titleId}
        data-location-panel=""
        // A bottom sheet below md standalone and below lg in the search bar (PANEL_SHEET); wider, a
        // menu under the bar.
        className={`max-w-full overflow-y-auto rounded-control border-control border-foreground bg-card p-2 text-left text-foreground ${PANEL_SHEET[mode]}`}
      >
        <p id={titleId} className="sr-only">
          Find events near you
        </p>
        <div className={`relative mb-2 flex items-center justify-end ${SHEET_HEAD[mode]}`}>
          <span aria-hidden="true" className="absolute left-1/2 h-2 w-10 -translate-x-1/2 rounded-full bg-surface-border" />
          <button
            type="button"
            popoverTarget={popoverId}
            popoverTargetAction="hide"
            aria-label="Close"
            className="flex size-12 items-center justify-center rounded-control"
          >
            <Icon className="size-6">
              <path d="M6 6l12 12M18 6 6 18" />
            </Icon>
          </button>
        </div>
        <div className="flex flex-wrap gap-x-2">
          {canLocate && (
            <button
              type="button"
              onClick={locateMe}
              aria-disabled={locating || undefined}
              data-location-option=""
              className={`${rowClass} w-auto flex-1 basis-40 whitespace-nowrap`}
            >
              <span className={iconBox}>
                <Icon>
                  <circle cx="12" cy="12" r="7" />
                  <circle cx="12" cy="12" r="2" />
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                </Icon>
              </span>
              Use my location
            </button>
          )}
          <button
            type="button"
            onClick={clearLocation}
            data-location-option=""
            className={`${rowClass} w-auto flex-1 basis-40 whitespace-nowrap`}
          >
            <span className={iconBox}>
              <Icon>
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
              </Icon>
            </span>
            All of Australia
          </button>
        </div>
        {/* Right under the button it answers. */}
        <p
          id={statusId}
          role="status"
          data-location-status=""
          className={`text-sm leading-5 ${panelStatus ? "mt-1 mb-2" : ""} ${danger ? "mx-2 text-danger error-icon" : "px-2 text-muted"}`}
        >
          {panelStatus?.text ?? ""}
          {panelStatus?.link && (
            <a
              href={panelStatus.link.href}
              className="mt-1 flex min-h-12 items-center font-semibold text-foreground underline underline-offset-4"
            >
              {panelStatus.link.label}
            </a>
          )}
        </p>
        <div className="mt-2 border-t border-surface-border px-2 pt-3">
          {/* "Suburb", not "Your suburb": names the field without asking for it as personal data
              (no autofill purpose). */}
          <label htmlFor={inputId} className="eyebrow block text-muted">
            Suburb
          </label>
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            name="near"
            value={value}
            onChange={(event) => {
              setDraft(event.target.value);
              setAnywhere(false);
              if (!locatingRef.current) setPanelStatus(null);
            }}
            onKeyDown={
              standalone
                ? (event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    applyTyped();
                  }
                : undefined
            }
            aria-describedby={danger ? statusId : undefined}
            list={listId}
            maxLength={NEAR_MAX_LENGTH}
            autoComplete="off"
            enterKeyHint="search"
            className="mt-1 min-h-12 w-full px-3 text-base text-foreground placeholder:text-muted focus-visible:outline-offset-0!"
          />
          <datalist id={listId}>
            {suggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>
        {recent && (
          <div role="group" aria-labelledby={recentId} className="mt-3">
            <p id={recentId} className="eyebrow px-2 pb-1 text-muted">
              Recent
            </p>
            {placeRow(recent, [storedState, isCurrent(recent) ? "current" : ""].filter(Boolean).join(" · "), storedState)}
          </div>
        )}
        <div role="group" aria-labelledby={suggestedId} className="mt-3">
          <p id={suggestedId} className="eyebrow px-2 pb-1 text-muted">
            Suggested
          </p>
          <ul>
            {suggested.map((place) => (
              <li key={place.name}>{placeRow(place.name, `${place.state}, Australia`, place.state)}</li>
            ))}
          </ul>
        </div>
        {/* Also there when the browser can't locate. */}
        <p className="mt-2 border-t border-surface-border px-2 pt-2 text-sm leading-5">
          <Link href="/privacy#location" className="inline-flex min-h-12 items-center text-foreground underline underline-offset-4">
            How we use your location
          </Link>
        </p>
      </div>
    </>
  );
}
