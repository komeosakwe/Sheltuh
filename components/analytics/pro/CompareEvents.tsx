"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import NotFoundMessage from "@/components/NotFoundMessage";
import ProNote from "@/components/pro/ProNote";
import { COMPARE_HREF } from "@/components/pro/pro-copy";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice, Panel } from "@/components/ui/Section";
import { getAnalyticsOverview } from "@/lib/api/analytics";
import { ApiError, type GetToken } from "@/lib/api/client";
import { compareEvents } from "@/lib/api/pro";
import { COMPARE_EVENTS, type AnalyticsOverview, type AnalyticsOverviewEvent, type EventComparison } from "@/lib/api/types";
import { useHostPlan } from "@/lib/auth/useHostPlan";
import AnalyticsGate from "../AnalyticsGate";
import { backLinkClass, useKeyedLoad } from "../shared";
import ComparisonTable from "./ComparisonTable";
import EventPicker from "./EventPicker";

/** The events in `?events=`, or none unless there are 2 to 5 different ones. */
export function readChosenEvents(raw: string | null): string[] {
  const ids = [...new Set((raw ?? "").split(",").map((id) => id.trim()).filter(Boolean))];
  return ids.length >= COMPARE_EVENTS.min && ids.length <= COMPARE_EVENTS.max ? ids : [];
}

/** The events that can be compared: sold here, those that are or were live first. */
export function comparableEvents(events: AnalyticsOverviewEvent[]): AnalyticsOverviewEvent[] {
  const here = events.filter((event) => event.ticketingMode !== "external");
  return [...here.filter((event) => event.status === "published"), ...here.filter((event) => event.status !== "published")];
}

/** /dashboard/analytics/compare: a host with Pro puts 2 to 5 of their own events side by side. */
export default function CompareEvents() {
  return (
    <AnalyticsGate title="Compare events" returnTo={COMPARE_HREF}>
      {(getToken) => <ForPro getToken={getToken} />}
    </AnalyticsGate>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Analytics">
        <Link href="/dashboard/analytics" className={backLinkClass}>
          &larr; Analytics
        </Link>
      </nav>
      <h1 className="dash-h1 break-words">Compare events</h1>
      {children}
    </div>
  );
}

function Failed({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <div>
      <Notice tone="danger" role="alert">
        {children}
      </Notice>
      <Button variant="outline" size="lg" className="mt-3" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function ForPro({ getToken }: { getToken: GetToken }) {
  const { status, plan, refetch } = useHostPlan();
  if (status === "loading") {
    return (
      <Frame>
        <LoadingState text="Loading your events…" />
      </Frame>
    );
  }
  if (status === "failed") {
    return (
      <Frame>
        <Failed onRetry={() => void refetch()}>Couldn&rsquo;t load this page.</Failed>
      </Frame>
    );
  }
  if (plan?.plan === "pro") return <Compare getToken={getToken} onNoPro={refetch} />;
  if (plan?.billing.available) {
    return (
      <Frame>
        <ProNote priceCents={plan.billing.priceCents}>Compare your events side by side</ProNote>
      </Frame>
    );
  }
  return <NotFoundMessage />;
}

function Compare({ getToken, onNoPro }: { getToken: GetToken; onNoPro: () => Promise<void> }) {
  const router = useRouter();
  const raw = useSearchParams().get("events");
  const chosen = useMemo(() => readChosenEvents(raw), [raw]);
  const [attempt, setAttempt] = useState(0);
  const loadEvents = useCallback(() => getAnalyticsOverview(getToken), [getToken]);
  const list = useKeyedLoad<AnalyticsOverview>(`events|${attempt}`, loadEvents);
  const [round, setRound] = useState(0);
  const key = `${chosen.join(",")}|${round}`;
  const loadComparison = useCallback(() => (chosen.length === 0 ? Promise.resolve(null) : compareEvents(chosen, getToken)), [chosen, getToken]);
  const result = useKeyedLoad<EventComparison | null>(key, loadComparison);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  /** The results asked for with Compare take focus when they arrive (not those of a page just opened). */
  const focusResults = useRef(false);

  const code = result.error instanceof ApiError ? result.error.status : null;
  useEffect(() => {
    if (code === 402) void onNoPro();
  }, [code, onNoPro]);

  const comparison = result.loading || result.error ? null : result.data;
  useEffect(() => {
    if (!comparison || !focusResults.current) return;
    focusResults.current = false;
    resultHeading.current?.focus();
  }, [comparison]);

  if (list.error) {
    return (
      <Frame>
        <Failed onRetry={() => setAttempt((n) => n + 1)}>Couldn&rsquo;t load your events.</Failed>
      </Frame>
    );
  }
  if (!list.data) {
    return (
      <Frame>
        <LoadingState text="Loading your events…" />
      </Frame>
    );
  }
  const events = comparableEvents(list.data.events);
  if (events.length < COMPARE_EVENTS.min) {
    return (
      <Frame>
        <p className="dash-body-m max-w-xl">You need at least {COMPARE_EVENTS.min} events that sell their tickets on Sheltüh.</p>
      </Frame>
    );
  }

  /** A refusal that's about the choice itself, said with the picker; anything else is a failed load. */
  const refusal =
    result.error instanceof ApiError
      ? code === 400
        ? (result.error.fieldErrors?.events ?? result.error.message)
        : code === 404
          ? "One of those events isn’t there any more. Choose again."
          : code === 409
            ? result.error.message
            : null
      : null;

  function compare(eventIds: string[]) {
    focusResults.current = true;
    if (eventIds.join(",") === chosen.join(",")) setRound((n) => n + 1);
    else router.replace(`${COMPARE_HREF}?events=${eventIds.map(encodeURIComponent).join(",")}`, { scroll: false });
  }

  return (
    <Frame>
      <div className="flex flex-col gap-12 sm:gap-16">
        <EventPicker events={events} initial={chosen} apiError={refusal} busy={chosen.length > 0 && result.loading} onCompare={compare} />
        {result.error && !refusal && code !== 402 ? (
          <Failed onRetry={() => setRound((n) => n + 1)}>{code === 429 && result.error instanceof ApiError ? result.error.message : "Couldn’t compare those events."}</Failed>
        ) : result.loading && chosen.length > 0 ? (
          <LoadingState text="Comparing your events…" />
        ) : comparison ? (
          <Panel>
            <h2 ref={resultHeading} tabIndex={-1} className="dash-h3 mb-6 outline-offset-2">
              Side by side
            </h2>
            <ComparisonTable comparison={comparison} />
          </Panel>
        ) : null}
      </div>
    </Frame>
  );
}
