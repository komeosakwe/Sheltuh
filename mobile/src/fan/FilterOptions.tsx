import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Linking, Platform, StyleSheet, View } from "react-native";
import { EVENT_CATEGORIES, type EventCategory } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Chip } from "~/ui/Chip";
import { TextLink } from "~/ui/TextLink";
import { DayStrip } from "./DayStrip";
import { AREA_SUBURBS, dayLabel, SORTS, stripDays, type AreaFilter, type EventFilters, type SortBy, type WhenFilter } from "./filters";
import { locateMe } from "./map/locate";
import { DENIED_NOTE, UNAVAILABLE_NOTE, type LocateNote } from "./map/LocateButton";

/**
 * The filter set's When and Scene sections as option chips (docs/design/app-fan-b1.md §6.5): Scene's one-section
 * sheets and Search's Filters sheet both build from these. Price is a range (PriceRange) in both.
 */

/** A single-select group of option chips, a radiogroup named for its section. */
function OptionGroup<T>({
  name,
  options,
  isSelected,
  onSelect,
}: {
  name: string;
  options: { label: string; value: T }[];
  isSelected: (value: T) => boolean;
  onSelect: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={name} style={styles.wrap}>
      {options.map((option) => (
        <Chip key={option.label} kind="option" label={option.label} selected={isSelected(option.value)} onPress={() => onSelect(option.value)} />
      ))}
    </View>
  );
}

const CATEGORY_OPTIONS: { label: string; value: EventCategory }[] = EVENT_CATEGORIES.map((category) => ({ label: category.label, value: category.value }));

/** D1's Type group, in its order and words. (Culture, Film and Food & drink aren't categories yet; Theatre is, and D1 leaves it out.) */
const TYPE_LABELS: readonly { value: EventCategory; label: string }[] = [
  { value: "live-music", label: "Music" },
  { value: "fashion", label: "Fashion" },
  { value: "art", label: "Art" },
  { value: "workshop", label: "Workshops" },
  { value: "pop-up", label: "Pop-ups" },
  { value: "theatre", label: "Theatre" },
];
const TYPE_OPTIONS: { label: string; value: EventCategory }[] = [
  ...TYPE_LABELS,
  // A category added since: still offered, under its own name.
  ...CATEGORY_OPTIONS.filter((option) => !TYPE_LABELS.some((known) => known.value === option.value)),
];

const SCENE_OPTIONS: { label: string; value: EventCategory | null }[] = [{ label: "Any", value: null }, ...CATEGORY_OPTIONS];

type DateChoice = "tonight" | "tomorrow" | "weekend" | "week" | "pick";

/**
 * App v8's Date group: Tonight, Tomorrow, This weekend, This week and Pick dates (which opens the 14-day strip).
 * Tapping the chosen one again sets any time.
 */
export function WhenOptions({ when, now, onSelect }: { when: WhenFilter; now: Date; onSelect: (when: WhenFilter) => void }) {
  const days = stripDays(now);
  const today = days[0]?.date ?? "";
  const tomorrow = days[1]?.date ?? "";
  const chosen: DateChoice | null =
    when.kind === "tonight"
      ? "tonight"
      : when.kind === "weekend"
        ? "weekend"
        : when.kind === "week"
          ? "week"
          : when.kind === "day"
            ? when.date === tomorrow
              ? "tomorrow"
              : "pick"
            : null;
  const [picking, setPicking] = useState(chosen === "pick");
  const options: { label: string; value: DateChoice }[] = [
    { label: "Tonight", value: "tonight" },
    { label: "Tomorrow", value: "tomorrow" },
    { label: "This weekend", value: "weekend" },
    { label: "This week", value: "week" },
    { label: "Pick dates", value: "pick" },
  ];
  const choose = (value: DateChoice) => {
    if (value === "pick") {
      setPicking(!picking);
      return;
    }
    setPicking(false);
    if (value === chosen) onSelect({ kind: "any" });
    else if (value === "tonight") onSelect({ kind: "tonight" });
    else if (value === "tomorrow") onSelect({ kind: "day", date: tomorrow });
    else if (value === "weekend") onSelect({ kind: "weekend" });
    else onSelect({ kind: "week", from: today });
  };
  return (
    <View style={styles.when}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Date" style={styles.wrap}>
        {options.map((option) => (
          <Chip
            key={option.value}
            kind={option.value === "pick" ? "menu" : "option"}
            label={option.value === "pick" && chosen === "pick" && when.kind === "day" ? dayLabel(when.date) : option.label}
            selected={option.value === "pick" ? chosen === "pick" || picking : chosen === option.value}
            onPress={() => choose(option.value)}
          />
        ))}
      </View>
      {picking ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Day">
          <DayStrip days={days} selected={when.kind === "day" ? when.date : null} onSelect={(date) => onSelect({ kind: "day", date })} />
        </View>
      ) : null}
    </View>
  );
}

const AREA_OPTIONS: { label: string; value: AreaFilter }[] = [
  { label: "Near me", value: "near" },
  ...AREA_SUBURBS.map(({ label, value }) => ({ label, value })),
];

type HereChange = Partial<Pick<EventFilters, "area" | "sort" | "here">>;

/**
 * Where the phone is, for Near me and Nearest: asked for on the tap that needs it (the permission too, never before),
 * then handed back with the choice. Not found or not allowed, nothing is chosen and the line under the options says so.
 */
function useWithHere(onSelect: (change: HereChange) => void) {
  const [finding, setFinding] = useState(false);
  const [note, setNote] = useState<LocateNote>(null);
  // Counts choices, so a position that arrives after another choice (or after the sheet closed) chooses nothing.
  const turn = useRef(0);
  useEffect(
    () => () => {
      turn.current = -1;
    },
    [],
  );
  const choose = (change: HereChange, needsHere: boolean) => {
    const mine = (turn.current += 1);
    setNote(null);
    setFinding(needsHere);
    if (!needsHere) {
      onSelect(change);
      return;
    }
    const failed = (why: "denied" | "unavailable") => {
      setFinding(false);
      setNote(why);
      AccessibilityInfo.announceForAccessibility(why === "denied" ? DENIED_NOTE : UNAVAILABLE_NOTE);
    };
    locateMe().then(
      (found) => {
        if (turn.current !== mine) return;
        if (found.status !== "found") {
          failed(found.status);
          return;
        }
        setFinding(false);
        onSelect({ ...change, here: { lat: found.region.latitude, lng: found.region.longitude } });
      },
      () => {
        if (turn.current === mine) failed("unavailable");
      },
    );
  };
  return { finding, note, choose };
}

/** Finding the phone, or why it couldn't be (with the way to the phone's settings when it isn't allowed). */
function HereNote({ finding, note }: { finding: boolean; note: LocateNote }) {
  if (!finding && !note) return null;
  return (
    <View>
      <AppText variant="fBodyS" tone="muted" accessibilityLiveRegion="polite">
        {finding ? "Finding where you are…" : note === "denied" ? DENIED_NOTE : UNAVAILABLE_NOTE}
      </AppText>
      {/* The web preview has no settings to open. */}
      {note === "denied" && Platform.OS !== "web" ? (
        <TextLink role="button" label="Open Settings" hint="Opens your phone’s settings" onPress={() => void Linking.openSettings().catch(() => undefined)} />
      ) : null}
    </View>
  );
}

/** App v8's Area group (D1): Near me (within 5 km), or one of Melbourne's suburbs. The chosen one again: all of Melbourne. */
export function AreaOptions({ area, onSelect }: { area: AreaFilter; onSelect: (change: HereChange) => void }) {
  const { finding, note, choose } = useWithHere(onSelect);
  return (
    <View style={styles.when}>
      <OptionGroup name="Area" options={AREA_OPTIONS} isSelected={(value) => value === area} onSelect={(value) => (value === area ? choose({ area: "any" }, false) : choose({ area: value }, value === "near"))} />
      <HereNote finding={finding} note={note} />
    </View>
  );
}

const SORT_OPTIONS: { label: string; value: SortBy }[] = SORTS.map(({ label, value }) => ({ label, value }));

/** App v8's Sort by group (D1): Soonest, Nearest, Most going. */
export function SortOptions({ sort, onSelect }: { sort: SortBy; onSelect: (change: HereChange) => void }) {
  const { finding, note, choose } = useWithHere(onSelect);
  return (
    <View style={styles.when}>
      <OptionGroup name="Sort by" options={SORT_OPTIONS} isSelected={(value) => value === sort} onSelect={(value) => choose({ sort: value }, value === "nearest")} />
      <HereNote finding={finding} note={note} />
    </View>
  );
}

/** App v8's Type group (D1): one at a time (API gap 3); the chosen one again sets any type. */
export function TypeOptions({ category, onSelect }: { category: EventCategory | null; onSelect: (category: EventCategory | null) => void }) {
  return <OptionGroup name="Type" options={TYPE_OPTIONS} isSelected={(value) => value === category} onSelect={(value) => onSelect(value === category ? null : value)} />;
}

type SceneOptionsProps = {
  category: EventCategory | null;
  /** The group's name: "Scene" in Scene's own sheet, "Scenes" in Search's. */
  name?: string;
} & (
  | { includeAny?: true; onSelect: (category: EventCategory | null) => void }
  /** Search's empty field: the categories only, each a way into results. */
  | { includeAny: false; onSelect: (category: EventCategory) => void }
);

/** Any, then each category: one at a time (API gap 3). */
export function SceneOptions(props: SceneOptionsProps) {
  const { category, name = "Scene" } = props;
  const isSelected = (value: EventCategory | null) => value === category;
  if (props.includeAny === false) {
    // Each goes to results, so they're buttons, not a radiogroup (the heading above names them).
    const { onSelect } = props;
    return (
      <View style={styles.wrap}>
        {CATEGORY_OPTIONS.map((option) => (
          <Chip key={option.label} kind="shortcut" label={option.label} selected={isSelected(option.value)} onPress={() => onSelect(option.value)} />
        ))}
      </View>
    );
  }
  return <OptionGroup name={name} options={SCENE_OPTIONS} isSelected={isSelected} onSelect={props.onSelect} />;
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  when: { rowGap: space(1.5) },
});
