import { Image } from "expo-image";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, View, type AccessibilityRole, type TextInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { cardTitle, initialsFor, type EventCategory, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { focusOn, useAnnouncement } from "~/ui/announce";
import { textActionLook, thumbRadius } from "~/ui/fan-look";
import { IMAGE_CACHE } from "~/ui/image-cache";
import { Icon } from "~/ui/Icon";
import { EventImage } from "./EventImage";
import { SceneOptions } from "./FilterOptions";
import { useLargeText } from "./large-text";
import { eventSuggestionLine, type HostSuggestion, type SuggestionGroups } from "./search-groups";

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
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy={IMAGE_CACHE} onError={() => setFailed(true)} />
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
                label={[cardTitle(event), line].filter(Boolean).join(", ")}
                onPress={() => onEvent(event)}
                leading={<EventImage event={event} uri={api?.assetUrl(event.imageUrl)} size={THUMB_SIZE} radius={thumbRadius(look, THUMB_SIZE)} />}
                title={cardTitle(event)}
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
  category: EventCategory | null;
  onRecent: (query: string) => void;
  /** Takes one search off the list. */
  onRemoveRecent: (query: string) => void;
  onScene: (category: EventCategory) => void;
}

/**
 * App v8's empty field (C6): Recent searches (each a row to search again, with Remove at its right), then Browse by
 * type, the categories as chips (each opens its results).
 */
export function StartSuggestions({ recent, category, onRecent, onRemoveRecent, onScene }: StartProps) {
  const palette = usePalette();
  const typeHeading = useRef<TextInstance>(null);
  return (
    <View style={styles.startGroups}>
      {recent.length > 0 ? (
        <View style={styles.group}>
          <AppText variant="fMonoRegular" tone="muted" accessibilityRole="header">
            Recent searches
          </AppText>
          <View>
            {recent.map((query, index) => (
              <View key={query} style={styles.recentRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Search again: ${query}`}
                  onPress={() => onRecent(query)}
                  style={({ pressed }) => [styles.recentWords, pressed && { opacity: 0.7 }]}
                >
                  <AppText variant="fBodyM" numberOfLines={1}>
                    {query}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${query} from recent searches`}
                  hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                  onPress={() => {
                    onRemoveRecent(query);
                    // The row goes: VoiceOver's focus moves on to the next group's heading when it was the last.
                    if (recent.length === 1 || index === recent.length - 1) focusOn(typeHeading);
                  }}
                  style={({ pressed }) => pressed && { opacity: 0.7 }}
                >
                  <AppText variant="fBodyS" style={[styles.underline, { color: palette.muted }]}>
                    Remove
                  </AppText>
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      <View style={styles.group}>
        <AppText ref={typeHeading} variant="fMonoRegular" tone="muted" accessibilityRole="header">
          Browse by type
        </AppText>
        <SceneOptions name="Browse by type" includeAny={false} category={category} onSelect={onScene} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // C6 as measured: Browse by type's label 17 under the last recent search's 37pt row; a label 8 over its rows or chips.
  startGroups: { rowGap: 17 },
  recentRow: { minHeight: 37, flexDirection: "row", alignItems: "center", columnGap: space(2) },
  recentWords: { flex: 1, minHeight: 37, justifyContent: "center" },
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
