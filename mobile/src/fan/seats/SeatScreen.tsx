import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import { useOnline } from "~/door/useOnline";
import {
  formatEventTime,
  eventZone,
  hasEnded,
  isSoldOut,
  type FlatSeat,
  type Quantities,
  type SeatKind,
  type SheltuhEvent,
} from "~/shared";
import { usePalette } from "~/theme/palette";
import { brand, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Chip } from "~/ui/Chip";
import { IconButton } from "~/ui/IconButton";
import { Sheet } from "~/ui/Sheet";
import { topBarTop } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { returnMessage, seatCheckout, seatCheckoutRequest, type SeatCheckoutRequest } from "./handoff";
import { availableCount, fromPrice, isSeatUnavailable, type AvailabilityRead, type SeatModel } from "./model";
import { CHOOSE_SEATS_AGAIN_ON_WEB, seatPickerLook } from "./options";
import { SeatBar, SeatDetails, continueLabel } from "./SeatBar";
import { SeatLegend } from "./SeatLegend";
import { SeatList } from "./SeatList";
import { MapHint, SeatMapCanvas, type SeatMapControl } from "./SeatMapCanvas";
import {
  chosenSeats,
  dropTaken,
  EMPTY_SUMMARY,
  clampGa,
  gaCap,
  holdCopy,
  keepSeatsOnNewMap,
  KIND_CONFIRM,
  plural,
  SEAT_HOLD_MINUTES,
  seatTotals,
  stepGa,
  toggleSeat,
} from "./selection";
import { STALE_AFTER_FAILURES, useAvailabilityPoll, useSeatMap } from "./useSeatMap";
import { ZOOM_STEP } from "./viewport";

/** After a checkout hands back, the buyer's own seats may still read as held for a few seconds (the CDN's 5, a poll's 10). */
const RETURN_GRACE_MS = 15_000;

export const OFFLINE_BLOCK = "You’re offline. Connect to continue: seats can’t be held without a connection.";
export const NONE_CHOSEN = "Choose a seat first.";

interface Props {
  api: ApiClient | null;
  event: SheltuhEvent;
  now: Date;
  onBack: () => void;
  /** Continue with the chosen seats (seatPickerLook.continueOpensWeb false): the route hands them to the native checkout. */
  onContinue: (request: SeatCheckoutRequest) => void;
  /** Continue while it opens the web's seat page (seatPickerLook.continueOpensWeb true). */
  onOpenWeb: () => Promise<void>;
}

type Message = { text: string; alert: boolean };

/**
 * The native seat picker (docs/design/seating.md, adapted to the app's dark fan side): the map or the list, the legend,
 * and the seat bar with Continue. Nothing is held while choosing; Continue hands the seats to the checkout (or, for
 * now, opens the web's seat page), which holds them. Availability is read every 10 seconds while the picker is in
 * front; seats taken meanwhile leave the selection with a message. A checkout that ends without tickets hands back how
 * it ended (handoff.ts), and the picker says it.
 */
export function SeatScreen({ api, event, now, onBack, onContinue, onOpenWeb }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { state, retry, reloadMap, setUnavailable } = useSeatMap(api, event);
  const model = state.status === "ready" ? state.model : null;
  const unavailable = state.status === "ready" ? state.unavailable : null;
  const online = useOnline();

  const kept = seatCheckout.kept(event.id);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => kept?.selectedIds ?? []);
  const [gaQuantities, setGaQuantities] = useState<Quantities>(() => kept?.gaQuantities ?? {});
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const [message, setMessage] = useState<Message | null>(null);
  const [failures, setFailures] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [tab, setTab] = useState<"map" | "list">("map");
  const [pendingKind, setPendingKind] = useState<FlatSeat | null>(null);
  const confirmedKinds = useRef(new Set<SeatKind>());
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(true);
  const [mapView, setMapView] = useState({ seatPx: 0, canZoomIn: true, canZoomOut: false });
  const grace = useRef<{ ids: ReadonlySet<string>; until: number } | null>(null);
  const mapControl = useRef<SeatMapControl | null>(null);
  const detailsRef = useRef<PressableInstance>(null);

  const say = useCallback((text: string) => AccessibilityInfo.announceForAccessibility(text), []);
  const show = useCallback(
    (next: Message | null) => {
      setMessage(next);
      if (next) say(next.text);
    },
    [say],
  );

  // A screen reader starts on the List (the map is one image to it; §5.3).
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isScreenReaderEnabled().then(
      (on) => {
        if (live && on) setTab("list");
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  // The latest selection and availability, for callbacks that run later (a focus, a poll's answer).
  const latest = useRef({ selectedIds, unavailable });
  useEffect(() => {
    latest.current = { selectedIds, unavailable };
  });

  // A replaced map (reloaded in place): availability starts again, and chosen seats no longer on it leave.
  const shownModel = useRef<SeatModel | null>(null);
  useEffect(() => {
    if (!model) return;
    const previous = shownModel.current;
    shownModel.current = model;
    if (!previous || previous.version === model.version) return;
    setFailures(0);
    const result = keepSeatsOnNewMap(previous.byId, model, latest.current.selectedIds);
    setSelectedIds(result.selectedIds);
    if (result.message) show({ text: result.message, alert: false });
  }, [model, show]);

  // The event read again: general admission beside the seats that can't all be booked any more is lowered, and said.
  const latestGa = useRef(gaQuantities);
  useEffect(() => {
    latestGa.current = gaQuantities;
  });
  useEffect(() => {
    if (!model) return;
    const result = clampGa(model, latest.current.selectedIds, latestGa.current);
    if (!result.message) return;
    setGaQuantities(result.quantities);
    show({ text: result.message, alert: false });
  }, [model, show]);

  // Back from checkout: how it ended (handoff.ts). Taken seats leave; a changed map reloads; the rest is said. Read
  // once the map is on screen (the outcome waits in handoff.ts until then).
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setBusy(false);
      if (!model) return () => setFocused(false);
      const outcome = seatCheckout.takeReturn(event.id);
      const { selectedIds: ids, unavailable: shown } = latest.current;
      // The poll that starts with this focus reads the selection from `latest`: it must already be the new one.
      const choose = (next: string[]) => {
        latest.current = { ...latest.current, selectedIds: next };
        setSelectedIds(next);
      };
      if (outcome?.kind === "done") {
        choose([]);
        setGaQuantities({});
      } else if (outcome) {
        const words = returnMessage(outcome, model, ids);
        if (outcome.kind === "seats_taken") {
          const gone = new Set(outcome.seatIds);
          choose(ids.filter((id) => !gone.has(id)));
          const positions = outcome.seatIds.map((id) => model.byId.get(id)?.position).filter((p): p is number => p !== undefined);
          if (shown) setUnavailable(new Set([...shown, ...positions]));
        } else if (outcome.kind === "map_changed") {
          reloadMap();
        } else {
          // Released or lapsed: the buyer's own seats may still read as held for a moment; don't call them "taken".
          grace.current = { ids: new Set(ids), until: Date.now() + RETURN_GRACE_MS };
        }
        if (words) show(words);
      }
      return () => setFocused(false);
    }, [event.id, model, reloadMap, setUnavailable, show]),
  );

  const ended = hasEnded(event, now);
  const zone = eventZone(event.timeZone);

  const onRead = useCallback(
    (read: AvailabilityRead) => {
      if (read.kind === "other-version") {
        reloadMap(read.version);
        return;
      }
      if (read.kind === "unreadable" || !model) {
        setFailures((n) => n + 1);
        return;
      }
      setUnavailable(read.unavailable);
      setFailures(0);
      setLastUpdated(formatEventTime(new Date().toISOString(), zone));
      const inGrace = grace.current && Date.now() < grace.current.until ? grace.current.ids : null;
      const result = dropTaken(model, latest.current.selectedIds, (seat) => !inGrace?.has(seat.id) && isSeatUnavailable(seat, read.unavailable, model.tierById));
      if (result.message) {
        setSelectedIds(result.selectedIds);
        show({ text: result.message, alert: false });
      }
    },
    [model, reloadMap, setUnavailable, show, zone],
  );
  useAvailabilityPoll({
    api,
    model,
    enabled: focused && !ended && !busy && state.status === "ready",
    onRead,
    onFailure: () => setFailures((n) => n + 1),
  });

  if (state.status !== "ready" || !model || !unavailable) {
    return <SeatStatus state={state} onRetry={retry} onBack={onBack} />;
  }

  const seats = chosenSeats(model, selectedIds);
  const totals = seatTotals(model, selectedIds, gaQuantities);
  const gaCount = Object.values(gaQuantities).reduce((n, q) => n + q, 0);
  const count = seats.length;
  const free = count + gaCount > 0 && totals.totalCents === 0;
  const opensWeb = seatPickerLook.continueOpensWeb;
  const available = availableCount(model.seats, unavailable, model.tierById);
  const everySeatTaken = available === 0 && count === 0;
  const takenLine = everySeatTaken
    ? isSoldOut(event)
      ? "Every seat is taken."
      : `Every seat is held by people checking out. Unbought seats return within ${SEAT_HOLD_MINUTES} minutes.`
    : null;
  const blocked = count === 0 ? NONE_CHOSEN : !online ? OFFLINE_BLOCK : null;
  const note = opensWeb ? CHOOSE_SEATS_AGAIN_ON_WEB : holdCopy(free);

  const onSeat = (seat: FlatSeat, confirmed = false) => {
    if (ended) return;
    const result = toggleSeat({ model, unavailable, selectedIds, gaQuantities, confirmedKinds: confirmedKinds.current }, seat, confirmed);
    if (result.kind === "confirm") {
      setPendingKind(result.seat);
      return;
    }
    if (result.kind === "refused") {
      show({ text: result.message, alert: false });
      return;
    }
    setSelectedIds(result.selectedIds);
    setMessage(null);
    grace.current = null;
    say(result.announcement);
  };

  const confirmKind = () => {
    const seat = pendingKind;
    if (!seat) return;
    confirmedKinds.current.add(seat.kind);
    setPendingKind(null);
    onSeat(seat, true);
  };

  const proceed = async () => {
    if (blocked || busy) return;
    seatCheckout.keep(event.id, { mapVersion: model.version, selectedIds, gaQuantities });
    if (opensWeb) {
      setBusy(true);
      try {
        await onOpenWeb();
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    const request = seatCheckoutRequest(model, event.slug, selectedIds, gaQuantities);
    seatCheckout.put(request);
    onContinue(request);
  };

  const showSection = (sectionId: string) => {
    const section = model.sections.find((s) => s.id === sectionId);
    if (!section?.bounds) return;
    mapControl.current?.fitBounds(section.bounds);
    say(`Showing ${section.label}. ${plural(availableCount(section.seats, unavailable, model.tierById), "seat", "seats")} available.`);
  };

  const stale = failures >= STALE_AFTER_FAILURES;
  const venue = event.venueName || "the venue";

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <View style={[styles.head, { paddingTop: topBarTop(insets.top) + space(1) }]}>
        <IconButton glass={40} icon="back" label={`Back to ${event.title}`} onPress={onBack} />
        <View style={styles.titleBlock}>
          <AppText variant="fH3" accessibilityRole="header" numberOfLines={1}>
            Choose seats
          </AppText>
          <AppText variant="metaS" tone="muted" numberOfLines={1}>
            {event.title}
          </AppText>
        </View>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Seat view">
        {(["map", "list"] as const).map((name) => {
          const on = tab === name;
          return (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={name === "map" ? "Map" : "List"}
              onPress={() => setTab(name)}
              style={styles.tab}
            >
              <AppText variant="fBodyMStrong" tone={on ? "foreground" : "muted"}>
                {name === "map" ? "Map" : "List"}
              </AppText>
              <View style={[styles.tabMark, { backgroundColor: on ? brand.signal : "transparent" }]} />
            </Pressable>
          );
        })}
      </View>
      <SeatLegend tiers={model.tiers} treatments={model.treatments} mixed={model.gaTiers.length > 0} />
      {!online ? (
        <Notice text="You’re offline. The seats shown may have changed." alert={false} />
      ) : stale ? (
        <Notice text={`Availability last updated ${lastUpdated ?? "a while ago"}. Seats may already be taken.`} alert={false} />
      ) : null}
      {ended ? <Notice text="Ticket sales for this event have ended." alert={false} /> : null}
      <View style={styles.fill}>
        {tab === "map" ? (
          <View style={styles.fill}>
            <SeatMapCanvas
              model={model}
              unavailable={unavailable}
              selected={selected}
              onSeat={onSeat}
              reducedMotion={reducedMotion}
              controlRef={mapControl}
              onViewSettled={setMapView}
              accessibilityLabel={`Seat map of ${venue}. ${plural(available, "seat", "seats")} available. To choose seats with a screen reader, use the List tab.`}
            />
            {model.sections.length >= 2 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsRow} contentContainerStyle={styles.chips}>
                {model.sections.map((section) => {
                  const left = availableCount(section.seats, unavailable, model.tierById);
                  return (
                    <Chip
                      key={section.id}
                      kind="plain"
                      label={`${section.label} · ${left > 0 ? `${left} left` : "Sold out"}`}
                      accessibilityLabel={`Show ${section.label}, ${left > 0 ? `${plural(left, "seat", "seats")} left` : "sold out"}`}
                      onPress={() => showSection(section.id)}
                    />
                  );
                })}
              </ScrollView>
            ) : null}
            <MapHint visible={mapView.seatPx > 0 && mapView.seatPx < 24} />
            <View style={styles.zoom}>
              <IconButton glass={40} icon="plus" label="Zoom in" hint={mapView.canZoomIn ? undefined : "At the closest zoom"} onPress={() => mapControl.current?.zoomBy(ZOOM_STEP)} />
              <IconButton glass={40} icon="minus" label="Zoom out" hint={mapView.canZoomOut ? undefined : "Showing the whole map"} onPress={() => mapControl.current?.zoomBy(1 / ZOOM_STEP)} />
              <IconButton glass={40} icon="map" label="Show the whole map" onPress={() => mapControl.current?.fitAll()} />
            </View>
          </View>
        ) : (
          <SeatList model={model} unavailable={unavailable} selected={selected} onSeat={onSeat} />
        )}
      </View>
      {message ? <Notice text={message.text} alert={message.alert} onDismiss={() => setMessage(null)} /> : null}
      {ended ? null : (
        <SeatBar
          count={count}
          totals={totals}
          from={fromPrice(model.tiers)}
          emptyLine={takenLine}
          onDetails={() => setDetailsOpen(true)}
          detailsRef={detailsRef}
          continueLabel={continueLabel(count, totals, opensWeb)}
          continueHint={opensWeb ? "Opens sheltuh.com.au in a browser" : "Opens checkout"}
          blocked={blocked}
          busy={busy}
          onContinue={() => void proceed()}
          note={note}
        />
      )}
      <Sheet visible={detailsOpen} title="Your seats" onClose={() => setDetailsOpen(false)} returnFocusTo={detailsRef}>
        <SeatDetails
          seats={seats}
          tierById={model.tierById}
          totals={totals}
          emptyText={takenLine ?? EMPTY_SUMMARY}
          onRemove={(seat) => onSeat(seat)}
          gaTiers={model.gaTiers}
          gaQuantities={gaQuantities}
          gaCap={(ticket) => gaCap(model, ticket, selectedIds, gaQuantities)}
          onStepGa={(ticket, delta) => {
            const step = stepGa(model, ticket, selectedIds, gaQuantities, delta);
            if (step.quantities) setGaQuantities(step.quantities);
            say(step.announcement);
          }}
          note={note}
        />
      </Sheet>
      <Sheet
        visible={pendingKind !== null}
        title={pendingKind && pendingKind.kind !== "standard" ? KIND_CONFIRM[pendingKind.kind].title : ""}
        onClose={() => setPendingKind(null)}
        primary={{ label: "Choose this seat", onPress: confirmKind }}
        action={{ label: "Cancel", onPress: () => setPendingKind(null) }}
        oneButton
      >
        <AppText variant="body">{pendingKind && pendingKind.kind !== "standard" ? KIND_CONFIRM[pendingKind.kind].body : ""}</AppText>
      </Sheet>
    </View>
  );
}

/** A line over the bar: a message (status, or an alert when something stopped the buyer), with Dismiss. */
function Notice({ text, alert, onDismiss }: { text: string; alert: boolean; onDismiss?: () => void }) {
  const palette = usePalette();
  return (
    <View style={[styles.notice, { backgroundColor: palette.card, borderColor: alert ? palette.danger : palette.surfaceBorder }]}>
      <View
        style={styles.fill}
        accessible
        accessibilityRole={alert ? "alert" : "text"}
        accessibilityLiveRegion={alert ? "assertive" : "polite"}
        accessibilityLabel={text}
      >
        <AppText variant="bodyS" tone={alert ? "danger" : "foreground"}>
          {text}
        </AppText>
      </View>
      {onDismiss ? <IconButton icon="close" label="Dismiss" compact onPress={onDismiss} /> : null}
    </View>
  );
}

/** Loading, a failed load, or no map: the picker's own states. */
function SeatStatus({ state, onRetry, onBack }: { state: ReturnType<typeof useSeatMap>["state"]; onRetry: () => void; onBack: () => void }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <View style={[styles.head, { paddingTop: topBarTop(insets.top) + space(1) }]}>
        <IconButton glass={40} icon="back" label="Back" onPress={onBack} />
        <AppText variant="fH3" accessibilityRole="header">
          Choose seats
        </AppText>
      </View>
      <View style={styles.status}>
        {state.status === "error" ? (
          <StateMessage alert title="We couldn’t load the seat map" body={state.message} action={{ label: "Try again", onPress: onRetry }} />
        ) : state.status === "no-map" ? (
          <StateMessage title="Seats aren’t on sale here" body="This event doesn’t have a seat map right now." action={{ label: "Back to the event", onPress: onBack }} />
        ) : (
          <View accessible accessibilityLabel="Loading the seat map" accessibilityState={{ busy: true }} style={[styles.loading, { backgroundColor: palette.surface }]} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", columnGap: space(1.5), paddingHorizontal: space(2), paddingTop: space(1), paddingBottom: space(1) },
  titleBlock: { flex: 1 },
  tabs: { flexDirection: "row", columnGap: space(2), paddingHorizontal: space(2) },
  tab: { minHeight: TARGET_MIN, justifyContent: "center", paddingHorizontal: space(1) },
  tabMark: { height: 2, marginTop: space(0.5), borderRadius: 1 },
  chipsRow: { position: "absolute", top: space(1), left: 0, right: 0 },
  chips: { columnGap: space(1), paddingHorizontal: space(1.5) },
  zoom: { position: "absolute", right: space(1.5), bottom: space(1.5), rowGap: space(1) },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
    marginHorizontal: space(2),
    marginVertical: space(1),
    paddingLeft: space(1.5),
    borderWidth: 1,
    borderRadius: 8,
    minHeight: TARGET_MIN,
  },
  status: { flex: 1, padding: space(2), justifyContent: "center" },
  loading: { flex: 1, borderRadius: 16 },
});

