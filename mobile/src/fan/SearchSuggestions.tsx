import { Image } from "expo-image";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, View, type AccessibilityRole, type TextInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { initialsFor, type EventCategory, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { announceQueued, focusOn, useAnnouncement } from "~/ui/announce";
import { textActionLook, thumbRadius } from "~/ui/fan-look";
import { Icon } from "~/ui/Icon";
import { EventImage } from "./EventImage";
import { EventRow } from "./EventRow";
import { SceneOptions } from "./FilterOptions";
import { useLargeText } from "./large-text";
import { eventSuggestionLine, type HostSuggestion, type SuggestionGroups } from "./search-groups";
import type { ComingUp } from "./useSearch";

/**
 * What Search shows before results (docs/design/app-fan-b1.md §6.5): with the field empty (or one character), Recent,
 * Scenes and Coming up; while typing, the suggestion groups (G1).
 */

/**
 * A group's label, a heading, with an optional text button at its right ("Clear"): the Figma's orange words on
 * black, or white and underlined (textActionLook, FanLook.textLink in the look in scope).
 */
function GroupLabel({
  label,
  action,
  ref,
}: {
  label: string;
  action?: { label: string; accessibilityLabel: string; onPress: () => void };
  /** For moving VoiceOver's focus to the heading (`focusOn`). */
  ref?: Ref<TextInstance>;
}) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const look = textActionLook(fanLook, palette);
  return (
    <View style={styles.groupLabel}>
      <AppText ref={ref} variant="label" tone="muted" accessibilityRole="header" style={styles.flex}>
        {label}
      </AppText>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.accessibilityLabel}
          onPress={action.onPress}
          style={({ pressed }) => [styles.textButton, pressed && { backgroundColor: palette.hover }]}
        >
          <AppText variant="button" style={[{ color: look.color }, look.underline && styles.underline]}>
            {action.label}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

function Group({ label, action, children }: { label: string; action?: Parameters<typeof GroupLabel>[0]["action"]; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <GroupLabel label={label} action={action} />
      <View>{children}</View>
    </View>
  );
}

/**
 * A suggestion: 56pt at least, a leading mark, a title and an optional line under it, a divider below. At large text
 * a line capped at one may run to LARGE_TEXT_LINES.
 */
function SuggestionRow({
  role,
  label,
  onPress,
  leading,
  title,
  sub,
  subVariant = "metaS",
  titleLines,
}: {
  role: AccessibilityRole;
  label: string;
  onPress: () => void;
  leading: ReactNode;
  title: string;
  sub?: string;
  subVariant?: "metaS" | "metaM";
  titleLines?: number;
}) {
  const palette = usePalette();
  const large = useLargeText();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      {leading}
      <View style={styles.flex}>
        <AppText variant={sub ? "itemTitle" : "body"} numberOfLines={titleLines && large ? LARGE_TEXT_LINES : titleLines}>
          {title}
        </AppText>
        {sub ? (
          <AppText variant={subVariant} tone="muted" numberOfLines={large ? LARGE_TEXT_LINES : 1}>
            {sub}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

/** How many lines a one-line title or line may take at large text. */
const LARGE_TEXT_LINES = 3;

/** A host's logo and an event's thumbnail, in points. */
const LOGO_SIZE = 40;
const THUMB_SIZE = 48;

function RecentRows({ recent, onRecent }: { recent: readonly string[]; onRecent: (query: string) => void }) {
  const palette = usePalette();
  return recent.map((query) => (
    <SuggestionRow
      key={query}
      role="button"
      label={`Search again: ${query}`}
      onPress={() => onRecent(query)}
      leading={<Icon name="recent" color={palette.muted} />}
      title={query}
    />
  ));
}

/** A host's logo, 40pt, round (the Figma) or radius 8 (thumbRadius); their initials on `surface` without one. */
function HostLogo({ host, api }: { host: HostSuggestion; api: ApiClient | null }) {
  const palette = usePalette();
  const look = useFanLook();
  const uri = api?.assetUrl(host.logoPath);
  const [failed, setFailed] = useState(false);
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.logo, { borderRadius: thumbRadius(look, LOGO_SIZE), backgroundColor: palette.surface }]}
    >
      {uri && !failed ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" onError={() => setFailed(true)} />
      ) : (
        <AppText variant="label">{initialsFor(host.name)}</AppText>
      )}
    </View>
  );
}

interface TypingProps {
  /** The words typed (trimmed). */
  term: string;
  /** The server has answered for exactly these words. */
  answered: boolean;
  groups: SuggestionGroups;
  /** A request is out: the suggestions shown are for earlier words. */
  busy: boolean;
  error: string | null;
  /** The filters the suggestions are narrowed by ("Free · Tonight"), or "" for none. */
  filtersLine: string;
  api: ApiClient | null;
  now: Date;
  onRecent: (query: string) => void;
  onScene: (category: EventCategory) => void;
  onHost: (host: HostSuggestion) => void;
  onEvent: (event: SheltuhEvent) => void;
  /** Asks for the suggestions again after an error. */
  onRetry: () => void;
}

/** G1: Recent, Scenes, Hosts, Events, each only when it has something; the filters set (if any) above them. */
export function TypingSuggestions({ term, answered, groups, busy, error, filtersLine, api, now, onRecent, onScene, onHost, onEvent, onRetry }: TypingProps) {
  const palette = usePalette();
  const look = useFanLook();
  const nothing =
    answered && !busy && !error && groups.recent.length + groups.scenes.length + groups.hosts.length + groups.events.length === 0;
  const nothingMessage = nothing ? `Nothing matches “${term}”. Try another word.` : null;
  const errorMessage = error ? `Couldn’t search. ${error}` : null;
  // iOS has no live regions: VoiceOver hears these only as announcements.
  useAnnouncement(nothingMessage);
  useAnnouncement(errorMessage);
  return (
    <View testID="search-suggestions" accessibilityState={{ busy }} style={styles.groups}>
      {filtersLine ? (
        // The Filters button is hidden while typing (Cancel takes its place): what's set is said here.
        <AppText variant="bodyS" tone="muted">
          {`Filters: ${filtersLine}`}
        </AppText>
      ) : null}
      {groups.recent.length > 0 ? (
        <Group label="Recent">
          <RecentRows recent={groups.recent} onRecent={onRecent} />
        </Group>
      ) : null}
      {groups.scenes.length > 0 ? (
        <Group label="Scenes">
          {groups.scenes.map((scene) => (
            <SuggestionRow
              key={scene.value}
              role="button"
              label={`Scene: ${scene.label}`}
              onPress={() => onScene(scene.value)}
              leading={<Icon name="search" color={palette.muted} />}
              title={scene.label}
              sub="Scene"
            />
          ))}
        </Group>
      ) : null}
      {groups.hosts.length > 0 ? (
        <Group label="Hosts">
          {groups.hosts.map((host) => (
            <SuggestionRow
              key={host.id}
              role="button"
              label={`Host: ${host.name}`}
              onPress={() => onHost(host)}
              leading={<HostLogo host={host} api={api} />}
              title={host.name}
              sub="Host"
            />
          ))}
        </Group>
      ) : null}
      {groups.events.length > 0 ? (
        <Group label="Events">
          {groups.events.map((event) => {
            const line = eventSuggestionLine(event, now);
            return (
              <SuggestionRow
                key={event.id}
                role="link"
                label={[event.title, line].filter(Boolean).join(", ")}
                onPress={() => onEvent(event)}
                leading={<EventImage event={event} uri={api?.assetUrl(event.imageUrl)} size={THUMB_SIZE} radius={thumbRadius(look, THUMB_SIZE)} />}
                title={event.title}
                titleLines={1}
                sub={line}
                subVariant="metaM"
              />
            );
          })}
        </Group>
      ) : null}
      {nothingMessage ? (
        <AppText variant="bodyS" tone="muted" accessibilityLiveRegion="polite">
          {nothingMessage}
        </AppText>
      ) : null}
      {errorMessage ? (
        <View style={styles.withRetry}>
          <View accessibilityLiveRegion="polite" style={styles.notice}>
            <Icon name="alert" size={20} color={palette.muted} />
            <AppText variant="bodyS" tone="muted" style={styles.flex}>
              {errorMessage}
            </AppText>
          </View>
          <Button hug variant="outline" label="Try again" accessibilityLabel="Try searching again" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  );
}

interface StartProps {
  recent: readonly string[];
  clearFailed: boolean;
  category: EventCategory | null;
  comingUp: ComingUp;
  api: ApiClient | null;
  now: Date;
  onRecent: (query: string) => void;
  /** Clears the recent searches: resolves true once they're gone from the phone. */
  onClearRecent: () => Promise<boolean>;
  onScene: (category: EventCategory) => void;
  onEvent: (event: SheltuhEvent) => void;
  onRetryComingUp: () => void;
}

const CLEAR_FAILED = "Couldn’t clear recent searches from this phone. Try again.";
const CLEARED = "Recent searches cleared";

/** The empty field: Recent (if any, clearable), the Scenes as chips, and Coming up. */
export function StartSuggestions({
  recent,
  clearFailed,
  category,
  comingUp,
  api,
  now,
  onRecent,
  onClearRecent,
  onScene,
  onEvent,
  onRetryComingUp,
}: StartProps) {
  const palette = usePalette();
  const comingUpError = comingUp.status === "error" ? `Couldn’t load what’s coming up. ${comingUp.message}` : null;
  // iOS has no live regions: VoiceOver hears these only as announcements.
  useAnnouncement(clearFailed ? CLEAR_FAILED : null);
  useAnnouncement(comingUpError);
  const scenesHeading = useRef<TextInstance>(null);
  // Clear goes with the group: VoiceOver's focus moves on to Scenes, then hears that it worked.
  const clearRecent = () => {
    const cleared = onClearRecent();
    focusOn(scenesHeading, () => {
      void cleared.then((done) => {
        if (done) announceQueued(CLEARED);
      });
    });
  };
  return (
    <View style={styles.groups}>
      {recent.length > 0 ? (
        <Group label="Recent" action={{ label: "Clear", accessibilityLabel: "Clear recent searches", onPress: clearRecent }}>
          <RecentRows recent={recent} onRecent={onRecent} />
        </Group>
      ) : null}
      {clearFailed ? (
        <AppText variant="bodyS" tone="muted" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {CLEAR_FAILED}
        </AppText>
      ) : null}
      <View style={styles.group}>
        <GroupLabel ref={scenesHeading} label="Scenes" />
        <SceneOptions name="Scenes" includeAny={false} category={category} onSelect={onScene} />
      </View>
      <View style={styles.group}>
        <GroupLabel label="Coming up" />
        {comingUp.status === "loading" ? (
          <View accessible accessibilityLabel="Loading events" accessibilityState={{ busy: true }} style={styles.placeholderRow}>
            <View style={[styles.placeholderBox, { backgroundColor: palette.surface }]} />
          </View>
        ) : comingUp.status === "error" ? (
          <View style={styles.withRetry} accessibilityLiveRegion="polite">
            <AppText variant="bodyS" tone="muted">
              {comingUpError}
            </AppText>
            <Button hug variant="outline" label="Try again" accessibilityLabel="Try loading what’s coming up again" onPress={onRetryComingUp} />
          </View>
        ) : comingUp.events.length === 0 ? (
          <AppText variant="bodyS" tone="muted">
            Nothing on yet.
          </AppText>
        ) : (
          <View>
            {comingUp.events.map((event, index) => (
              <EventRow
                key={event.id}
                event={event}
                imageUri={api?.assetUrl(event.imageUrl)}
                now={now}
                last={index === comingUp.events.length - 1}
                onPress={() => onEvent(event)}
              />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  groups: { rowGap: space(3) },
  group: { rowGap: space(1) },
  groupLabel: { flexDirection: "row", alignItems: "center", minHeight: 20, columnGap: space(1) },
  textButton: { minHeight: 48, minWidth: 48, justifyContent: "center", alignItems: "center", borderRadius: radius.control, paddingHorizontal: space(1), marginVertical: -space(1.5) },
  underline: { textDecorationLine: "underline" },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(2),
    paddingVertical: space(1),
    borderBottomWidth: 1,
    marginHorizontal: -space(1),
    paddingHorizontal: space(1),
  },
  logo: { width: LOGO_SIZE, height: LOGO_SIZE, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  notice: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  placeholderRow: { minHeight: 112, paddingVertical: space(2) },
  placeholderBox: { width: 80, height: 80, borderRadius: radius.control },
  withRetry: { rowGap: space(1), alignItems: "flex-start" },
});
