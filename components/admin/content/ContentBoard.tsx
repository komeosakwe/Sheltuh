"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import Toast, { useToast } from "@/components/ui/Toast";
import { ApiError } from "@/lib/api/client";
import { getContentBoard, isContentChanged, updateContentItem } from "@/lib/api/content-board";
import { useAuth } from "@/lib/auth/AuthContext";
import { melbourneDay, NO_FILTERS, STAGE_LABELS, type ContentBoard as Board, type ContentFilters, type ContentItem, type ContentStage } from "@/lib/content-board";
import { adminButtonClass, adminTextButtonClass, T } from "../admin-ui";
import SalesAdminPage from "../sales/SalesAdminPage";
import ContentBoardView from "./ContentBoardView";
import ContentCalendar, { type CalendarMode } from "./ContentCalendar";
import ContentCampaignsSheet from "./ContentCampaignsSheet";
import ContentItemSheet, { type ItemSheetTarget } from "./ContentItemSheet";
import ContentList from "./ContentList";
import { errorText, lookups } from "./content-parts";

const PATH = "/admin/content";
const VIEWS = [
  { key: "board", label: "Board" },
  { key: "calendar", label: "Calendar" },
  { key: "list", label: "List" },
] as const;
type View = (typeof VIEWS)[number]["key"];

/** A name over 40 letters is cut in a toast. */
const short = (title: string) => ([...title].length > 40 ? `${[...title].slice(0, 39).join("")}…` : title);

/**
 * /admin/content (docs/architecture-content-board.md): content ideas, scripts,
 * posts and campaigns, as a Board, a Calendar and a List over one load. The
 * address holds the view. Admins and the sales role; nothing here posts
 * anywhere or sends email.
 */
export default function ContentBoard() {
  const { getAccessToken } = useAuth();
  const params = useSearchParams();
  const toast = useToast();
  const view: View = VIEWS.find(({ key }) => key === params.get("view"))?.key ?? "board";

  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sheet, setSheet] = useState<ItemSheetTarget | null>(null);
  const [campaigns, setCampaigns] = useState(false);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const [filters, setFilters] = useState<ContentFilters>(NO_FILTERS);
  const [calendar, setCalendar] = useState<{ mode: CalendarMode; on: string }>(() => ({ mode: "month", on: melbourneDay(new Date().toISOString()) }));

  useEffect(() => {
    let live = true;
    getContentBoard(getAccessToken)
      .then((loaded) => {
        if (!live) return;
        setBoard(loaded);
        setLoadError(null);
      })
      .catch((err) => live && setLoadError(errorText(err, "Couldn’t load the content board. Try again.")));
    return () => {
      live = false;
    };
  }, [getAccessToken, attempt]);

  const names = useMemo(() => (board ? lookups(board) : null), [board]);

  const putItem = useCallback((item: ContentItem) => {
    setBoard((b) => (b ? { ...b, items: b.items.some((i) => i.id === item.id) ? b.items.map((i) => (i.id === item.id ? item : i)) : [...b.items, item] } : b));
  }, []);

  async function move(item: ContentItem, to: ContentStage) {
    setProblem(null);
    // Scheduled needs a time: the sheet asks for it.
    if (to === "scheduled" && !item.scheduledAt) {
      setSheet({ id: item.id, stage: "scheduled" });
      return;
    }
    putItem({ ...item, stage: to });
    setSaving((s) => new Set(s).add(item.id));
    try {
      const saved = await updateContentItem(item.id, item.version, { stage: to }, getAccessToken);
      putItem(saved);
      toast.show(`Moved “${short(item.title)}” to ${STAGE_LABELS[to]}.`);
    } catch (err) {
      if (isContentChanged(err) && err instanceof ApiError && err.body?.item) {
        putItem(err.body.item as ContentItem);
        setProblem(`Someone else changed “${short(item.title)}”, so it wasn’t moved. Look again, then move it.`);
      } else if (err instanceof ApiError && err.status === 404) {
        setBoard((b) => (b ? { ...b, items: b.items.filter((i) => i.id !== item.id) } : b));
        setProblem(`“${short(item.title)}” isn’t on the board any more.`);
      } else {
        putItem(item);
        setProblem(`“${short(item.title)}” wasn’t moved. ${errorText(err, "Try again.")}`);
      }
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(item.id);
        return next;
      });
    }
  }

  const newItem = (
    <button type="button" disabled={!board} onClick={() => setSheet({ id: null })} className={adminButtonClass("outline")}>
      New item
    </button>
  );

  return (
    <SalesAdminPage title="Content" spacing={24} action={newItem}>
      <Toast controls={toast} />
      <div className="flex flex-wrap items-end justify-between gap-x-6 border-b border-surface-border">
        <nav aria-label="Content views">
          <ul className="flex gap-x-8">
            {VIEWS.map(({ key, label }) => (
              <li key={key}>
                <Link
                  href={key === "board" ? PATH : `${PATH}?view=${key}`}
                  scroll={false}
                  data-content-view={key}
                  aria-current={view === key ? "page" : undefined}
                  className={`-mb-px inline-flex min-h-11 items-center border-b-2 ${T.label} ${
                    view === key ? "border-foreground text-foreground" : "border-transparent text-muted hover:text-foreground"
                  }`}
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <button type="button" disabled={!board} onClick={() => setCampaigns(true)} className={`${adminTextButtonClass} mb-1`}>
          Campaigns
          {board && <span className={`ml-1 ${T.monoS} no-underline`}>{`· ${board.campaigns.length}`}</span>}
        </button>
      </div>

      {problem && (
        <div className="flex flex-col items-start gap-1">
          <Notice tone="danger" role="alert">
            {problem}
          </Notice>
          <button type="button" onClick={() => setProblem(null)} className={`${adminTextButtonClass} -ml-1`}>
            Dismiss
          </button>
        </div>
      )}

      {!board || !names ? (
        loadError ? (
          <div className="flex flex-col items-start gap-4">
            <Notice tone="danger" role="alert">
              {loadError}
            </Notice>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className={adminButtonClass("outline")}>
              Try again
            </button>
          </div>
        ) : (
          <LoadingState text="Loading content…" />
        )
      ) : view === "board" ? (
        <ContentBoardView items={board.items} team={board.team} names={names} saving={saving} onOpen={(item) => setSheet({ id: item.id })} onMove={move} onAdd={(stage) => setSheet({ id: null, stage })} />
      ) : view === "calendar" ? (
        <ContentCalendar
          items={board.items}
          mode={calendar.mode}
          on={calendar.on}
          today={melbourneDay(new Date().toISOString())}
          onMode={(mode) => setCalendar((c) => ({ ...c, mode }))}
          onGo={(on) => setCalendar((c) => ({ ...c, on }))}
          onOpen={(item) => setSheet({ id: item.id })}
          onAdd={(day) => setSheet({ id: null, day })}
        />
      ) : (
        <ContentList board={board} names={names} filters={filters} onFilters={setFilters} onOpen={(item) => setSheet({ id: item.id })} />
      )}

      {board && (
        <>
          <ContentItemSheet
            target={sheet}
            board={board}
            onClose={() => setSheet(null)}
            onSaved={(item, verb) => {
              putItem(item);
              // Events picked in the sheet join the board's list once saved.
              setAttempt((n) => (item.eventId && !board.events.some((e) => e.id === item.eventId) ? n + 1 : n));
              setSheet(null);
              toast.show(`${verb} “${short(item.title)}”.`);
            }}
            onChanged={putItem}
            onDeleted={(item) => {
              setBoard((b) => (b ? { ...b, items: b.items.filter((i) => i.id !== item.id) } : b));
              setSheet(null);
              toast.show(`Deleted “${short(item.title)}”.`);
            }}
          />
          <ContentCampaignsSheet
            open={campaigns}
            board={board}
            onClose={() => setCampaigns(false)}
            onSaved={(campaign, events, verb) => {
              setBoard((b) =>
                b
                  ? {
                      ...b,
                      campaigns: b.campaigns.some((c) => c.id === campaign.id) ? b.campaigns.map((c) => (c.id === campaign.id ? campaign : c)) : [...b.campaigns, campaign],
                      events: [...b.events, ...events.filter((e) => !b.events.some((known) => known.id === e.id))],
                    }
                  : b,
              );
              toast.show(`${verb} “${short(campaign.name)}”.`);
            }}
            onDeleted={(campaign) => {
              setBoard((b) =>
                b
                  ? {
                      ...b,
                      campaigns: b.campaigns.filter((c) => c.id !== campaign.id),
                      items: b.items.map((i) => (i.campaignId === campaign.id ? { ...i, campaignId: null } : i)),
                    }
                  : b,
              );
              toast.show(`Deleted “${short(campaign.name)}”.`);
            }}
          />
        </>
      )}
    </SalesAdminPage>
  );
}
