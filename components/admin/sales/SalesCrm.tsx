"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import Toast, { useToast } from "@/components/ui/Toast";
import { useIsDesktop } from "@/components/ui/useIsDesktop";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { changeSalesAddress, deleteSalesPerson, getSalesCrm, getSalesRecord, isPersonChanged, logSales, updateSalesPerson, type SalesAddressChange } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  columnLabel,
  columnOf,
  placeOf,
  SALES_TRACKS,
  salesDay,
  stepFor,
  todayQueue,
  TRACK_LABELS,
  type SalesCard,
  type SalesColumnKey,
  type SalesCrm as Crm,
  type SalesLogKind,
  type SalesPersonInput,
  type SalesTodo,
  type SalesTrack,
  type SalesWhose,
} from "@/lib/sales";
import { adminListHref } from "../admin-list-url";
import AdminPage from "../AdminPage";
import { adminButtonClass, AdminEmpty, adminTextButtonClass, T } from "../admin-ui";
import SalesAddSheet from "./SalesAddSheet";
import SalesDiscard, { type TypedPart } from "./SalesDiscard";
import type { EmailDraft } from "./SalesEmailWriter";
import SalesList from "./SalesList";
import SalesMoveSheet from "./SalesMoveSheet";
import SalesNumbers from "./SalesNumbers";
import SalesPersonSheet from "./SalesPersonSheet";
import SalesPipeline, { type MoveOrigin } from "./SalesPipeline";
import SalesTargetsSheet from "./SalesTargetsSheet";
import SalesToday from "./SalesToday";
import { listFilters, listParams, type ListFilters } from "./sales-list";
import { adminNames, clockText, GONE, isGone, salesErrorText, shortName, unsavedText } from "./sales-text";
import { here, replaceAddress, useBackEntry } from "./useBackEntry";
import type { OnUnsaved } from "./useUnsaved";

const PATH = "/admin/sales";
const VIEWS = [
  { key: "today", label: "Today" },
  { key: "pipeline", label: "Pipeline" },
  { key: "list", label: "List" },
  { key: "numbers", label: "Numbers" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const FAILED = "Couldn’t save that. Try again.";
/** Coming back to the tab loads again, this often at most. */
const REFRESH_MS = 60_000;
/** Safari allows 100 address changes in 30 seconds, so a search isn't written at every letter. */
const TYPING_MS = 500;
/** A toast waits for the dialog that's closing: until it has, screen readers can't hear the page behind it. */
const TOAST_DELAY_MS = 150;
/** What opens over a view besides someone's record. Each one's history entry has its name; a record's is their id. */
const SHEETS = ["add", "targets", "filter", "gmail", "found"] as const;
type SheetName = (typeof SHEETS)[number];
const isSheet = (name: string): name is SheetName => SHEETS.some((sheet) => sheet === name);
/** The history entry of moving someone from their card. */
const MOVING = "move:";
/** Half-typed in a record or the Add people sheet, so closing it asks. An email is kept instead. */
const ASKED: readonly TypedPart[] = ["add", "details", "address", "note", "reminder"];
/** Half-typed in a record, so it doesn't close by itself. */
const IN_RECORD: readonly TypedPart[] = ["details", "address", "note", "reminder", "email"];
/** The next person on Today, or its heading. */
const NEXT = ["[data-sales-next]", "#sales-todo"];
const WHOSE_KEY = "sheltuh-sales-whose";
const TRACK_KEY = "sheltuh-sales-track";

function remembered(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: it's only for this visit.
  }
}

const whereNow = () => `${window.location.pathname}${window.location.search}`;
const isTrack = (value: string | null): value is SalesTrack => SALES_TRACKS.some((track) => track === value);

/** The record that's open. */
interface OpenPerson {
  id: string;
  /** With its step ready. */
  ready: boolean;
  gone: boolean;
  /** The column they were in. */
  from: SalesColumnKey;
}

interface Moving {
  id: string;
  origin: MoveOrigin | null;
  /** Straight to why they're closed. */
  why?: boolean;
}

/** Whoever's orange button on Today wasn't saved. */
interface FailedStep {
  id: string;
  error: string;
  /** The same, for when they aren't next any more. */
  elsewhere: string;
}

/**
 * Everyone as just loaded. The board has only the start of long notes, so
 * whoever's are here whole keep them while the start is still the same.
 * `reread`: it isn't, for the person whose record is open. Theirs stay as they
 * were until the record has been loaded again.
 */
function keepNotes(loaded: readonly SalesCard[], before: readonly SalesCard[], openId: string | undefined): { people: SalesCard[]; reread: boolean } {
  const whole = new Map(before.filter(({ notesCut }) => !notesCut).map(({ id, notes }) => [id, notes]));
  let reread = false;
  const people = loaded.map((card) => {
    const notes = card.notesCut && whole.get(card.id);
    if (notes === undefined) return card;
    const same = notes.startsWith(card.notes);
    if (!same && card.id !== openId) return card;
    if (!same) reread = true;
    return { ...card, notes, notesCut: undefined };
  });
  return { people, reread };
}

/**
 * /admin/sales (docs/design/sales-crm.md): Today, Pipeline, List and Numbers
 * over one load of everyone, and the sheets they share. The address holds the
 * view and its filters; whose people to show is remembered on the device.
 */
export default function SalesCrm() {
  const { getAccessToken } = useAuth();
  const params = useSearchParams();
  const now = useMinuteNow();
  const toast = useToast();

  const [crm, setCrm] = useState<Crm | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [open, setOpen] = useState<OpenPerson | null>(null);
  const [said, setSaid] = useState("");
  const [revision, setRevision] = useState(0);
  const [moving, setMoving] = useState<Moving | null>(null);
  /** Asking whether to throw away what's typed, and what to do then. */
  const [asking, setAsking] = useState<{ parts: readonly TypedPart[]; discard: () => void } | null>(null);
  /** Dropped in another column and being saved: they show there already. */
  const [dropped, setDropped] = useState<ReadonlyMap<string, SalesColumnKey>>(new Map());
  /** A drop that wasn't saved, or someone who's gone: said above the view. */
  const [problem, setProblem] = useState<string | null>(null);
  /** What wasn't saved after the record or sheet it was in had closed: said on every view until it's dismissed. */
  const [unsaved, setUnsaved] = useState<readonly string[]>([]);
  const [dragging, setDragging] = useState(false);
  /** Whose one-press step is being saved, and whose wasn't. */
  const [stepping, setStepping] = useState<string | null>(null);
  const [failedStep, setFailedStep] = useState<FailedStep | null>(null);
  const [whoseSaved, setWhoseSaved] = useState(() => remembered(WHOSE_KEY));
  const [trackSaved, setTrackSaved] = useState(() => remembered(TRACK_KEY));
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  /** Where focus goes once what had it is gone: the first of these on the page. `ifLost`: only when nothing else has it. */
  const [focusOn, setFocusOn] = useState<{ first: string[]; ifLost?: boolean } | null>(null);
  /** How many times anyone has been changed here, so a load that began before one is dropped. */
  const edits = useRef(0);
  const latest = useRef<Crm | null>(null);
  /** Something was logged or removed, so the week's emails and replies have changed: everyone's loaded again once their record is closed. */
  const stale = useRef(false);
  /** What's half-typed in whatever's open. */
  const typed = useRef(new Set<TypedPart>());
  /** Emails that haven't been sent, by person, for as long as the page is open. */
  const drafts = useRef(new Map<string, EmailDraft>());

  const view: View = VIEWS.find(({ key }) => key === params.get("view"))?.key ?? "today";
  const paramTrack = params.get("track");
  const savedTrack = isTrack(trackSaved) ? trackSaved : "host";
  const track = isTrack(paramTrack) ? paramTrack : savedTrack;
  const desktop = useIsDesktop();
  // On a computer the filters are dropdowns.
  const shownSheet = sheet === "filter" && desktop ? null : sheet;
  const filters: ListFilters = { ...listFilters(params, isTrack(paramTrack) ? paramTrack : "all"), q: query };

  /** What's open now, for whatever was being saved or loaded meanwhile. */
  const live = useRef<{ view: View; open: OpenPerson | null; moving: Moving | null }>({ view, open, moving });
  useEffect(() => {
    live.current = { view, open, moving };
  });

  /** What's on screen, and what the next change starts from. */
  const change = useCallback((update: (current: Crm) => Crm) => {
    if (!latest.current) return;
    latest.current = update(latest.current);
    setCrm(latest.current);
  }, []);
  const putPeople = useCallback(
    (people: SalesCard[]) => {
      edits.current += 1;
      change((current) => ({ ...current, people: current.people.map((person) => people.find(({ id }) => id === person.id) ?? person) }));
    },
    [change],
  );

  useEffect(() => {
    let cancelled = false;
    const before = edits.current;
    getSalesCrm(getAccessToken).then(
      (value) => {
        if (cancelled) return;
        // Someone was changed while it loaded, so it may not have that.
        if (edits.current !== before) return setAttempt((n) => n + 1);
        const { open: record, moving: mover } = live.current;
        const { people, reread } = keepNotes(value.people, latest.current?.people ?? [], record?.id);
        if (record && !people.some(({ id }) => id === record.id)) {
          // Deleted meanwhile: their record says so until it's closed.
          const gone = latest.current?.people.find(({ id }) => id === record.id);
          if (gone) people.push(gone);
          setOpen({ ...record, gone: true });
        }
        if (mover && !people.some(({ id }) => id === mover.id)) {
          setMoving(null);
          setProblem(GONE);
        }
        if (reread) setRevision((n) => n + 1);
        const next = { ...value, people };
        latest.current = next;
        // Someone else may be next now, and the button that had focus gone.
        if (document.activeElement?.matches("[data-sales-next]")) setFocusOn({ first: NEXT, ifLost: true });
        setCrm(next);
        setLoadedAt(Date.now());
        setLoadError(null);
      },
      (err: unknown) => {
        if (!cancelled) setLoadError(salesErrorText(err, "Couldn’t load sales. Try again."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, getAccessToken]);
  const reload = () => setAttempt((n) => n + 1);

  // Back from another tab: what was sent or answered meanwhile. Not under an open sheet, which may hold a half-written email.
  const quiet = shownSheet === null && open === null && moving === null && !dragging && dropped.size === 0;
  useEffect(() => {
    if (!quiet) return;
    const refresh = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt >= REFRESH_MS) setAttempt((n) => n + 1);
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [quiet, loadedAt]);

  // Runs after the drawer's and the sheets' own effects, which give focus back to what opened them.
  useEffect(() => {
    if (!focusOn) return;
    if (focusOn.ifLost && document.activeElement && document.activeElement !== document.body) return;
    for (const selector of [...focusOn.first, `[data-sales-view="${view}"]`]) {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) continue;
      target.focus();
      // The whole Next card, not only its button: on a small phone the name would stay under the header.
      target.closest("[data-sales-next-card]")?.scrollIntoView?.({ block: "nearest" });
      return;
    }
  }, [focusOn, view]);

  /** A search that isn't in the address yet, and the address it's for. */
  const unwritten = useRef<{ at: string; address: string } | null>(null);
  const writeSearch = useCallback(() => {
    if (unwritten.current?.at === whereNow()) replaceAddress(unwritten.current.address);
    unwritten.current = null;
  }, []);
  /** The address filters gave while their sheet was open: the entry under the sheet's still has the old one. */
  const filtered = useRef<string | null>(null);
  /** Filters replace the address; another view adds to it. */
  const replace = useCallback((next: Record<string, string | undefined>) => {
    const href = adminListHref(PATH, next);
    filtered.current = here() ? href : null;
    replaceAddress(href);
  }, []);
  const go = (next: Record<string, string | undefined>) => {
    writeSearch();
    window.history.pushState(null, "", adminListHref(PATH, next));
    setQuery("");
    setProblem(null);
    setFailedStep(null);
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const back = () => {
      if (filtered.current !== null && !here()) {
        replaceAddress(filtered.current);
        filtered.current = null;
      }
      // Back to a List that was left before its search was written.
      if (unwritten.current?.at === whereNow()) writeSearch();
      setQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [writeSearch]);
  const address = view === "list" ? adminListHref(PATH, { view, ...listParams(filters) }) : null;
  useEffect(() => {
    if (!address) return;
    unwritten.current = address === whereNow() ? null : { at: whereNow(), address };
    if (!unwritten.current) return;
    const timer = setTimeout(writeSearch, TYPING_MS);
    return () => clearTimeout(timer);
  }, [address, writeSearch]);

  const names = useMemo(() => adminNames(crm?.admins ?? []), [crm?.admins]);
  const today = now === null ? null : salesDay(now);
  const people = useMemo(() => {
    if (!crm || dropped.size === 0) return crm?.people ?? [];
    return crm.people.map((person) => {
      const to = dropped.get(person.id);
      return to ? { ...person, ...placeOf(to) } : person;
    });
  }, [crm, dropped]);
  const saving = useMemo(() => new Set(dropped.keys()), [dropped]);

  const whose: SalesWhose = whoseSaved === "none" || crm?.admins.some(({ id }) => id === whoseSaved) ? whoseSaved : "all";
  const onWhose = (next: SalesWhose) => {
    setWhoseSaved(next);
    remember(WHOSE_KEY, next);
    setFailedStep(null);
  };
  const onTrack = (next: SalesTrack) => {
    setTrackSaved(next);
    remember(TRACK_KEY, next);
    setProblem(null);
    replace({ view, track: next });
  };
  const onFilters = (next: ListFilters) => {
    setQuery(next.q);
    // The search follows once it's settled (above).
    if (next.track !== filters.track || next.stage !== filters.stage || next.source !== filters.source || next.event !== filters.event || next.sort !== filters.sort || next.descending !== filters.descending) {
      replace({ view, ...listParams(next) });
    }
  };

  /** Saves what was changed, if nobody else has changed it since; if someone has, their version comes on screen. */
  async function save(person: SalesCard, changes: Partial<SalesPersonInput>): Promise<SalesCard> {
    const was = Object.fromEntries((Object.keys(changes) as (keyof SalesPersonInput)[]).map((field) => [field, person[field]]));
    try {
      const saved = await updateSalesPerson(person.id, changes, getAccessToken, was);
      putPeople([saved]);
      setRevision((n) => n + 1);
      return saved;
    } catch (err) {
      if (isPersonChanged(err)) {
        try {
          putPeople([(await getSalesRecord(person.id, getAccessToken)).person]);
        } catch {
          // Everyone's instead. The change that wasn't saved is still said below.
          reload();
        }
      } else if (isGone(err)) markGone(person.id);
      throw err;
    }
  }
  /** One of their other addresses; their main one is `save`d. */
  async function changeAddress(person: SalesCard, change: SalesAddressChange): Promise<SalesCard> {
    try {
      const saved = await changeSalesAddress(person.id, change, getAccessToken);
      putPeople([saved]);
      setRevision((n) => n + 1);
      return saved;
    } catch (err) {
      // The address has gone, not them: what they have now comes on screen.
      if (isGone(err)) {
        try {
          putPeople([(await getSalesRecord(person.id, getAccessToken)).person]);
        } catch (again) {
          if (isGone(again)) markGone(person.id);
        }
      }
      throw err;
    }
  }
  async function log(person: SalesCard, kind: SalesLogKind, note: string): Promise<SalesCard> {
    try {
      const { person: saved } = await logSales(person.id, kind, note, getAccessToken);
      putPeople([saved]);
      setRevision((n) => n + 1);
      stale.current = true;
      return saved;
    } catch (err) {
      if (isGone(err)) markGone(person.id);
      throw err;
    }
  }

  const remove = (id: string) => {
    edits.current += 1;
    change((current) => ({ ...current, people: current.people.filter((person) => person.id !== id) }));
  };
  /** Deleted by someone else: their open record says so until it's closed. */
  const markGone = (id: string) => {
    const record = live.current.open;
    if (record?.id === id) setOpen({ ...record, gone: true });
    else {
      remove(id);
      setMoving((current) => (current?.id === id ? null : current));
      setProblem(GONE);
      setFocusOn({ first: NEXT, ifLost: true });
    }
  };
  const onUnsaved: OnUnsaved = (person, what, err) => {
    setUnsaved((current) => [...current, unsavedText(person, what, err)]);
    // This says who's gone.
    if (isGone(err)) setProblem((current) => (current === GONE ? null : current));
  };
  /** Said once whatever's closing has closed. */
  // A shortened name at the end has its own dots.
  const say = (text: string) => void setTimeout(() => toast.show(text.replace(/…\.$/, "…")), TOAST_DELAY_MS);
  const refreshIfStale = () => {
    if (!stale.current) return;
    stale.current = false;
    reload();
  };
  const openPerson = (id: string, ready = false) => {
    const person = latest.current?.people.find((other) => other.id === id);
    if (!person) return;
    writeSearch();
    setSaid("");
    setFailedStep(null);
    setOpen({ id, ready, gone: false, from: columnOf(person) });
  };
  const openSheet = (name: SheetName) => {
    writeSearch();
    setSheet(name);
  };
  const closeSheet = (name: SheetName) => setSheet((current) => (current === name ? null : current));
  /** Focus goes back to what opened it. That may have gone: they've moved, or were marked do not contact. */
  const closePerson = () => {
    if (!open) return;
    const { id, gone, from } = open;
    const now = latest.current?.people.find((other) => other.id === id);
    const card = `[data-sales-card="${CSS.escape(id)}"] [data-card-link]`;
    const row = `[data-sales-person="${CSS.escape(id)}"]`;
    if (gone) remove(id);
    setFocusOn({
      first: view === "pipeline" ? [card, ...(now ? [`#sales-column-${columnOf(now)}`] : []), `#sales-column-${from}`] : view === "list" ? [row, "#sales-count"] : [row, ...NEXT],
      ifLost: true,
    });
    setOpen(null);
    refreshIfStale();
  };

  /**
   * After something that can finish a step: on Today, when they were due and
   * now aren't, their record closes and the next person has focus. Not over
   * something half-typed. When it was closed while this was being saved, that's
   * only said, and someone else's record stays as it is.
   */
  const finishStep = (before: SalesCard, after: SalesCard, text = "Saved.") => {
    if (!today || !latest.current) return;
    const { open: record, view: onScreen } = live.current;
    const isOpen = record?.id === before.id;
    if (isOpen && IN_RECORD.some((part) => typed.current.has(part))) return;
    const due = (person: SalesCard) => {
      const task = stepFor(person, today);
      return task !== null && task.from <= today;
    };
    const done = onScreen === "today" && due(before) && !due(after);
    if (isOpen && !done) return;
    const queue = todayQueue(latest.current, today, whose);
    const next = queue.due[0] ?? queue.fresh[0];
    say(!done ? text : next ? `${text} Next is ${shortName(next.person)}.` : `${text} That’s everything for today.`);
    if (record && !isOpen) return;
    // Its own button may be the next person's by now. Anywhere else they've gone since, they stay.
    if (done) setFocusOn({ first: NEXT, ifLost: !isOpen && !document.activeElement?.matches("[data-sales-next]") });
    setOpen(null);
    refreshIfStale();
  };

  /** Today's orange button: closing and a suggested move are done in one press. */
  async function takeStep({ person, task }: SalesTodo) {
    if (task.action !== "close" && !task.to) return openPerson(person.id, true);
    if (stepping) return;
    setStepping(person.id);
    setFailedStep(null);
    try {
      const saved = await save(person, task.to ? placeOf(task.to) : { ...placeOf("closed"), closeReason: "no_reply" });
      finishStep(person, saved);
    } catch (err) {
      // Gone is already said (markGone).
      if (isGone(err)) return;
      // Another view: it's said on Today's card otherwise, and going back there clears that.
      if (live.current.view !== "today") return onUnsaved(person, task.to ? `they weren’t moved to ${columnLabel(person.track, task.to)}` : "they weren’t closed", err);
      const name = shortName(person);
      setFailedStep({
        id: person.id,
        error: salesErrorText(err, FAILED),
        elsewhere: isPersonChanged(err) ? `Someone else changed ${name} just now, so nothing was saved.` : `Couldn’t save that for ${name}. Try again from their record.`,
      });
      setFocusOn({ first: NEXT, ifLost: true });
    } finally {
      setStepping(null);
    }
  }

  async function drop(id: string, to: SalesColumnKey) {
    const person = latest.current?.people.find((other) => other.id === id);
    if (!person || dropped.has(id)) return;
    const name = shortName(person);
    setProblem(null);
    toast.dismiss();
    setDropped((current) => new Map(current).set(id, to));
    try {
      await save(person, placeOf(to));
      toast.show(`${name} moved to ${columnLabel(person.track, to)}.`);
    } catch (err) {
      setProblem(
        isPersonChanged(err)
          ? `Someone else changed ${name} just now, so they weren’t moved. Try again.`
          : isGone(err)
            ? GONE
            : salesErrorText(err, `Couldn’t move ${name}. It’s still in ${columnLabel(person.track, columnOf(person))}. Try again.`),
      );
    } finally {
      setDropped((current) => {
        const rest = new Map(current);
        rest.delete(id);
        return rest;
      });
    }
  }

  function moved(before: SalesCard, after: SalesCard, text: string) {
    const { open: record, moving: mover } = live.current;
    const origin = mover?.id === before.id ? mover.origin : null;
    setMoving((current) => (current?.id === before.id ? null : current));
    setProblem(null);
    if (record?.id === before.id) {
      setSaid(text);
      finishStep(before, after);
      return;
    }
    say(text);
    if (origin) {
      setFocusOn({
        first: [
          `[data-sales-card="${CSS.escape(after.id)}"] [data-sales-move]`,
          ...(origin.next ? [`[data-sales-card="${CSS.escape(origin.next)}"] [data-card-link]`] : []),
          `#sales-column-${origin.from}`,
        ],
      });
    }
  }

  const added = (newPeople: SalesCard[], skipped: number, stopped: number) => {
    edits.current += 1;
    change((current) => ({ ...current, people: [...current.people, ...newPeople] }));
    closeSheet("add");
    const [only] = newPeople;
    const rest = [skipped > 0 && `${skipped} skipped: already in sales.`, stopped > 0 && `${stopped} skipped: they asked us to stop.`];
    say(
      newPeople.length === 1 && skipped + stopped === 0
        ? `${shortName(only)} added to ${TRACK_LABELS[only.track].toLowerCase()}.`
        : [`${newPeople.length} added.`, ...rest].filter(Boolean).join(" "),
    );
  };

  const person = open ? crm?.people.find(({ id }) => id === open.id) : undefined;
  const beingMoved = moving ? crm?.people.find(({ id }) => id === moving.id) : undefined;
  const add = () => openSheet("add");

  const onTyped = useCallback((part: TypedPart, on: boolean) => void (on ? typed.current.add(part) : typed.current.delete(part)), []);
  /** True when none of `parts` is half-typed. Otherwise it asks first, and `discard` is what happens if that's to go. */
  const mayDiscard = (parts: readonly TypedPart[], discard: () => void) => {
    if (!parts.some((part) => typed.current.has(part))) return true;
    setAsking({ parts, discard });
    return false;
  };
  const closeBoth = () => {
    setSheet(null);
    closePerson();
  };
  const mayClose = () => mayDiscard(ASKED, closeBoth);
  const mayLeaveMove = (leave: () => void) => mayDiscard(["close"], leave);
  const stopMoving = () => setMoving(null);
  const discard = () => {
    for (const part of asking?.parts ?? []) typed.current.delete(part);
    setAsking(null);
    asking?.discard();
  };
  useBackEntry(open ? open.id : moving ? `${MOVING}${moving.id}` : shownSheet, crm !== null, {
    onBack() {
      // One thing at a time: whatever's over it goes first.
      if (asking) {
        setAsking(null);
        return false;
      }
      if (moving) {
        if (!mayLeaveMove(stopMoving)) return false;
        stopMoving();
        return !open;
      }
      if (!mayClose()) return false;
      closeBoth();
      return true;
    },
    onForward(name) {
      if (isSheet(name)) {
        const where: Partial<Record<SheetName, boolean>> = { targets: view === "today", filter: view === "list" && !desktop, gmail: view === "today" && !!crm?.mail, found: view === "today" && !!crm?.mail };
        if (where[name] === false) return false;
        openSheet(name);
        return true;
      }
      const id = name.replace(MOVING, "");
      if (!latest.current?.people.some((other) => other.id === id)) {
        setProblem(GONE);
        return false;
      }
      if (name.startsWith(MOVING)) setMoving({ id, origin: null });
      else openPerson(id);
      return true;
    },
  });

  const notice = problem && (
    <Notice tone="danger" role="alert">
      {problem}
    </Notice>
  );

  function content() {
    if (!crm || !today) {
      if (!loadError) return <LoadingState text="Loading sales…" />;
      return (
        <div className="flex flex-col items-start gap-4">
          <Notice tone="danger" role="alert">
            {loadError}
          </Notice>
          <button type="button" className={adminButtonClass("outline")} onClick={reload}>
            Try again
          </button>
        </div>
      );
    }
    const whoseProps = { whose, onWhose, me: crm.me, admins: crm.admins, names };
    if (crm.people.length === 0 && (view === "pipeline" || view === "list")) {
      return (
        <AdminEmpty
          title="Nobody here yet"
          action={
            <button type="button" className={adminButtonClass("outline")} onClick={add}>
              Add people
            </button>
          }
        >
          Add the first person you want to contact.
        </AdminEmpty>
      );
    }
    switch (view) {
      case "today":
        return (
          <SalesToday
            {...whoseProps}
            crm={crm}
            today={today}
            onStep={takeStep}
            onReady={(todo) => openPerson(todo.person.id, true)}
            onOpen={openPerson}
            busy={stepping}
            error={failedStep}
            onAdd={add}
            onTargets={() => openSheet("targets")}
            onRefresh={reload}
            mailSheet={sheet === "gmail" || sheet === "found" ? sheet : null}
            onMailSheet={openSheet}
            onMailClose={() => {
              setSheet((current) => (current === "gmail" || current === "found" ? null : current));
              // "3 found in Gmail" has gone once they're all answered.
              setFocusOn({ first: ["#sales-todo"], ifLost: true });
            }}
          />
        );
      case "pipeline":
        return (
          <SalesPipeline
            {...whoseProps}
            people={people}
            saving={saving}
            track={track}
            onTrack={onTrack}
            today={today}
            closedHref={adminListHref(PATH, { view: "list", track, stage: "closed" })}
            onClosed={() => go({ view: "list", track, stage: "closed" })}
            notice={notice}
            onOpen={openPerson}
            onMove={(id, origin) => setMoving({ id, origin })}
            onDrop={drop}
            onDragging={setDragging}
            onAdd={add}
          />
        );
      case "list":
        return <SalesList {...whoseProps} people={people} today={today} filters={filters} onFilters={onFilters} onOpen={openPerson} sheet={shownSheet === "filter"} onSheet={() => openSheet("filter")} onSheetClose={() => closeSheet("filter")} />;
      case "numbers":
        return <SalesNumbers crm={crm} today={today} track={track} onTrack={onTrack} />;
    }
  }

  return (
    <AdminPage
      crumbs={[{ href: "/admin", label: "Admin" }]}
      title="Sales"
      spacing={24}
      action={
        <button type="button" disabled={!crm} className={adminButtonClass("outline")} onClick={add}>
          Add people
        </button>
      }
    >
      <nav aria-label="Sales views" className="border-b border-surface-border">
        <ul className="flex flex-wrap justify-between gap-x-2 md:justify-start md:gap-x-8">
          {VIEWS.map(({ key, label }) => {
            const next = { view: key === "today" ? undefined : key };
            return (
              <li key={key}>
                <Link
                  href={adminListHref(PATH, next)}
                  data-sales-view={key}
                  aria-current={view === key ? "page" : undefined}
                  // The four share what's loaded, so nothing goes to the server.
                  onNavigate={(event) => {
                    event.preventDefault();
                    if (view !== key) go(next);
                  }}
                  className={`-mb-px inline-flex min-h-11 items-center border-b-2 ${T.label} ${
                    view === key ? "border-foreground text-foreground" : "border-transparent text-muted hover:text-foreground"
                  }`}
                >
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {unsaved.length > 0 && (
        // In sight wherever the page is scrolled to: whoever pressed it has gone on.
        <div className="sticky top-[calc(var(--header-h)+env(safe-area-inset-top))] z-20 flex flex-col items-start gap-1 bg-background py-2">
          <Notice tone="danger" role="alert">
            {unsaved.map((text, index) => (
              <p key={index} className="break-words">
                {text}
              </p>
            ))}
          </Notice>
          <button
            type="button"
            className={`${adminTextButtonClass} -ml-1`}
            onClick={() => {
              setUnsaved([]);
              // This button goes. The page stays where it's scrolled to.
              document.querySelector<HTMLElement>(`[data-sales-view="${view}"]`)?.focus({ preventScroll: true });
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {crm && loadError && (
        <div className="flex flex-col items-start gap-1">
          <Notice tone="danger" role="alert">{`Couldn’t refresh. This is from ${clockText(loadedAt)}.`}</Notice>
          <button type="button" className={`${adminTextButtonClass} -ml-1`} onClick={reload}>
            Try again
          </button>
        </div>
      )}

      {view !== "pipeline" && notice}
      {content()}

      <Toast controls={toast} />
      {crm && today && (
        <>
          {/* Before what it's about: that lets go of the page last. */}
          <SalesDiscard open={asking !== null} onKeep={() => setAsking(null)} onDiscard={discard} />
          <SalesAddSheet open={sheet === "add"} track={view === "list" && filters.track !== "all" ? filters.track : view === "pipeline" ? track : "host"} onClose={() => closeSheet("add")} onAdded={added} mayClose={mayClose} onTyped={onTyped} />
          <SalesTargetsSheet
            open={sheet === "targets"}
            targets={crm.targets}
            onClose={() => closeSheet("targets")}
            onSaved={(targets) => {
              edits.current += 1;
              change((current) => ({ ...current, targets }));
              closeSheet("targets");
              say("Targets saved.");
            }}
          />
          {/* Beside the drawer it can open over, not inside it: its keys would reach the drawer's. Before it, so it lets go of the page first. */}
          <SalesMoveSheet
            person={beingMoved}
            why={moving?.why ?? false}
            today={today}
            save={save}
            onClose={stopMoving}
            mayLeave={mayLeaveMove}
            onTyped={onTyped}
            onUnsaved={onUnsaved}
            onMoved={(after, text) => beingMoved && moved(beingMoved, after, text)}
          />
          <SalesPersonSheet
            person={person}
            gone={open?.gone ?? false}
            ready={open?.ready ?? false}
            today={today}
            admins={crm.admins}
            names={names}
            revision={revision}
            said={said}
            onSaid={setSaid}
            onUnsaved={onUnsaved}
            save={save}
            changeAddress={changeAddress}
            log={log}
            onLoaded={(loaded) => putPeople([loaded])}
            onRemoved={() => {
              stale.current = true;
              setRevision((n) => n + 1);
            }}
            onGone={() => person && markGone(person.id)}
            onMove={(why = false) => person && setMoving({ id: person.id, origin: null, why })}
            onStep={finishStep}
            onClose={closePerson}
            mayClose={mayClose}
            onTyped={onTyped}
            draftOf={(id) => drafts.current.get(id)}
            onDraft={(id, draft) => void (draft ? drafts.current.set(id, draft) : drafts.current.delete(id))}
            onDelete={async (target) => {
              try {
                await deleteSalesPerson(target.id, getAccessToken);
              } catch (err) {
                if (isGone(err)) markGone(target.id);
                throw err;
              }
              remove(target.id);
              drafts.current.delete(target.id);
              const { open: record, view: onScreen } = live.current;
              if (record?.id === target.id) {
                setOpen(null);
                setFocusOn({ first: onScreen === "list" ? ["#sales-count"] : NEXT });
                refreshIfStale();
              }
              say("Deleted.");
            }}
          />
        </>
      )}
    </AdminPage>
  );
}
