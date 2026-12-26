"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import Toast, { useToast } from "@/components/ui/Toast";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { deleteSalesPerson, getSalesCrm, getSalesRecord, isPersonChanged, logSales, updateSalesPerson } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  columnLabel,
  columnOf,
  personTitle,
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
import SalesList from "./SalesList";
import SalesMoveSheet from "./SalesMoveSheet";
import SalesNumbers from "./SalesNumbers";
import SalesPersonSheet from "./SalesPersonSheet";
import SalesPipeline, { type MoveOrigin } from "./SalesPipeline";
import SalesTargetsSheet from "./SalesTargetsSheet";
import SalesToday from "./SalesToday";
import { listFilters, listParams, type ListFilters } from "./sales-list";
import { adminNames, clockText, GONE, isGone, salesErrorText } from "./sales-text";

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

const isTrack = (value: string | null): value is SalesTrack => SALES_TRACKS.some((track) => track === value);

/** The record that's open. */
interface OpenPerson {
  id: string;
  /** With its step ready. */
  ready: boolean;
  gone: boolean;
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
  const [sheet, setSheet] = useState<"add" | "targets" | null>(null);
  const [open, setOpen] = useState<OpenPerson | null>(null);
  const [said, setSaid] = useState("");
  const [revision, setRevision] = useState(0);
  const [moving, setMoving] = useState<{ id: string; origin: MoveOrigin | null } | null>(null);
  /** Dropped in another column and being saved: they show there already. */
  const [dropped, setDropped] = useState<ReadonlyMap<string, SalesColumnKey>>(new Map());
  /** A drop that wasn't saved, or someone who's gone: said above the view. */
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState<{ id: string; error: string | null } | null>(null);
  const [whoseSaved, setWhoseSaved] = useState(() => remembered(WHOSE_KEY));
  const [trackSaved, setTrackSaved] = useState(() => remembered(TRACK_KEY));
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  /** Where focus goes once what had it is gone: the first of these on the page. */
  const [focusOn, setFocusOn] = useState<string[] | null>(null);
  /** How many times anyone has been changed here, so a load that began before one is dropped. */
  const edits = useRef(0);
  const latest = useRef<Crm | null>(null);

  const view: View = VIEWS.find(({ key }) => key === params.get("view"))?.key ?? "today";
  const paramTrack = params.get("track");
  const savedTrack = isTrack(trackSaved) ? trackSaved : "host";
  const track = isTrack(paramTrack) ? paramTrack : savedTrack;
  const filters: ListFilters = { ...listFilters(params, isTrack(paramTrack) ? paramTrack : "all"), q: query };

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
        latest.current = value;
        setCrm(value);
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
  const quiet = sheet === null && open === null && moving === null && !dragging && dropped.size === 0;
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
    for (const selector of [...focusOn, `[data-sales-view="${view}"]`]) {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) continue;
      target.focus();
      // The whole Next card, not only its button: on a small phone the name would stay under the header.
      target.closest("[data-sales-next-card]")?.scrollIntoView?.({ block: "nearest" });
      return;
    }
  }, [focusOn, view]);

  /** Filters replace the address; another view adds to it. */
  const replace = useCallback((next: Record<string, string | undefined>) => window.history.replaceState(null, "", adminListHref(PATH, next)), []);
  const go = (next: Record<string, string | undefined>) => {
    window.history.pushState(null, "", adminListHref(PATH, next));
    setQuery("");
    setProblem(null);
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const back = () => setQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const address = view === "list" ? adminListHref(PATH, { view, ...listParams(filters) }) : null;
  useEffect(() => {
    if (!address || address === `${window.location.pathname}${window.location.search}`) return;
    const timer = setTimeout(() => window.history.replaceState(null, "", address), TYPING_MS);
    return () => clearTimeout(timer);
  }, [address]);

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
    if (next.track !== filters.track || next.stage !== filters.stage || next.source !== filters.source || next.sort !== filters.sort || next.descending !== filters.descending) {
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
  async function log(person: SalesCard, kind: SalesLogKind, note: string): Promise<SalesCard> {
    try {
      const { person: saved } = await logSales(person.id, kind, note, getAccessToken);
      putPeople([saved]);
      setRevision((n) => n + 1);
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
    if (open?.id === id) setOpen({ ...open, gone: true });
    else {
      remove(id);
      setProblem(GONE);
    }
  };
  const openPerson = (id: string, ready = false) => {
    setSaid("");
    setOpen({ id, ready, gone: false });
  };
  const closePerson = () => {
    if (open?.gone) {
      remove(open.id);
      setFocusOn(["[data-sales-next]", "#sales-todo"]);
    }
    setOpen(null);
  };

  /**
   * After something that can finish a step: on Today, when they were due and
   * now aren't, their record closes and the next person has focus.
   */
  const finishStep = (before: SalesCard, after: SalesCard): boolean => {
    if (view !== "today" || !today || !latest.current) return false;
    const due = (person: SalesCard) => {
      const task = stepFor(person, today);
      return task !== null && task.from <= today;
    };
    if (!due(before) || due(after)) return false;
    const queue = todayQueue(latest.current, today, whose);
    const next = queue.due[0] ?? queue.fresh[0];
    setOpen(null);
    setFocusOn(["[data-sales-next]", "#sales-todo"]);
    toast.show(next ? `Saved. Next is ${personTitle(next.person)}.` : "Saved. That’s everything for today.");
    return true;
  };

  /** Today's orange button: closing and a suggested move are done in one press. */
  async function takeStep({ person, task }: SalesTodo) {
    if (task.action !== "close" && !task.to) return openPerson(person.id, true);
    if (step && step.error === null) return;
    setStep({ id: person.id, error: null });
    try {
      const saved = await save(person, task.to ? placeOf(task.to) : { ...placeOf("closed"), closeReason: "no_reply" });
      setStep(null);
      finishStep(person, saved);
    } catch (err) {
      setStep(isGone(err) ? null : { id: person.id, error: salesErrorText(err, FAILED) });
    }
  }

  async function drop(id: string, to: SalesColumnKey) {
    const person = latest.current?.people.find((other) => other.id === id);
    if (!person || dropped.has(id)) return;
    const name = personTitle(person);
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
    const origin = moving?.origin;
    setMoving(null);
    setProblem(null);
    if (open) {
      setSaid(text);
      finishStep(before, after);
      return;
    }
    toast.show(text);
    if (origin) {
      setFocusOn([
        `[data-sales-card="${CSS.escape(after.id)}"] [data-sales-move]`,
        ...(origin.next ? [`[data-sales-card="${CSS.escape(origin.next)}"] [data-card-link]`] : []),
        `#sales-column-${origin.from}`,
      ]);
    }
  }

  const added = (newPeople: SalesCard[], skipped: number, stopped: number) => {
    edits.current += 1;
    change((current) => ({ ...current, people: [...current.people, ...newPeople] }));
    setSheet(null);
    const [only] = newPeople;
    const rest = [skipped > 0 && `${skipped} skipped: already in sales.`, stopped > 0 && `${stopped} skipped: they asked us to stop.`];
    toast.show(
      newPeople.length === 1 && skipped + stopped === 0
        ? `${personTitle(only)} added to ${TRACK_LABELS[only.track].toLowerCase()}.`
        : [`${newPeople.length} added.`, ...rest].filter(Boolean).join(" "),
    );
  };

  const person = open ? crm?.people.find(({ id }) => id === open.id) : undefined;
  const beingMoved = moving ? crm?.people.find(({ id }) => id === moving.id) : undefined;
  const add = () => setSheet("add");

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
          <Button variant="outline" onClick={reload}>
            Try again
          </Button>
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
            busy={step && step.error === null ? step.id : null}
            error={step?.error ? step : null}
            onAdd={add}
            onTargets={() => setSheet("targets")}
            onRefresh={reload}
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
        return <SalesList {...whoseProps} people={people} today={today} filters={filters} onFilters={onFilters} onOpen={openPerson} />;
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
        <ul className="flex justify-between gap-2 md:justify-start md:gap-8">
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

      {crm && loadError && (
        <div className="flex flex-col items-start gap-1">
          <Notice tone="danger" role="alert">{`Couldn’t refresh. This is from ${clockText(loadedAt)}.`}</Notice>
          <button type="button" className={adminTextButtonClass} onClick={reload}>
            Try again
          </button>
        </div>
      )}

      {view !== "pipeline" && notice}
      {content()}

      <Toast controls={toast} />
      {crm && today && (
        <>
          <SalesAddSheet open={sheet === "add"} track={view === "list" && filters.track !== "all" ? filters.track : view === "pipeline" ? track : "host"} onClose={() => setSheet(null)} onAdded={added} />
          <SalesTargetsSheet
            open={sheet === "targets"}
            targets={crm.targets}
            onClose={() => setSheet(null)}
            onSaved={(targets) => {
              edits.current += 1;
              change((current) => ({ ...current, targets }));
              setSheet(null);
              toast.show("Targets saved.");
            }}
          />
          {/* Beside the drawer it can open over, not inside it: its keys would reach the drawer's. Before it, so it lets go of the page first. */}
          <SalesMoveSheet
            person={beingMoved}
            today={today}
            save={save}
            onClose={() => setMoving(null)}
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
            save={save}
            log={log}
            onLoaded={(loaded) => putPeople([loaded])}
            onRemoved={() => setRevision((n) => n + 1)}
            onGone={() => person && markGone(person.id)}
            onMove={() => person && setMoving({ id: person.id, origin: null })}
            onStep={finishStep}
            onClose={closePerson}
            onDelete={async (target) => {
              await deleteSalesPerson(target.id, getAccessToken);
              setOpen(null);
              remove(target.id);
              setFocusOn(["[data-sales-next]", "#sales-todo"]);
              toast.show("Deleted.");
            }}
          />
        </>
      )}
    </AdminPage>
  );
}
