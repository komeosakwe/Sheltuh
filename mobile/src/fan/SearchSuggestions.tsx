import { Image } from "expo-image";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type AccessibilityRole } from "react-native";
import type { ApiClient } from "~/api/client";
import { initialsFor, type EventCategory, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { useAnnouncement } from "~/ui/announce";
import { Icon } from "~/ui/Icon";
import { EventImage } from "./EventImage";
import { EventRow } from "./EventRow";
import { SceneOptions } from "./FilterOptions";
import { eventSuggestionLine, type HostSuggestion, type SuggestionGroups } from "./search-groups";
import type { ComingUp } from "./useSearch";

/**
 * What Search shows before results (docs/design/app-fan-b1.md §6.5): with the field empty (or one character), Recent,
 * Scenes and Coming up; while typing, the suggestion groups (G1).
 */

/** A group's label, a heading, with an optional text button at its right ("Clear"). */
function GroupLabel({ label, action }: { label: string; action?: { label: string; accessibilityLabel: string; onPress: () => void } }) {
  const palette = usePalette();
  return (
    <View style={styles.groupLabel}>
      <AppText variant="label" tone="muted" accessibilityRole="header" style={styles.flex}>
        {label}
      </AppText>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.accessibilityLabel}
          onPress={action.onPress}
          style={({ pressed }) => [styles.textButton, pressed && { backgroundColor: palette.hover }]}
        >
          <AppText variant="button" style={styles.underline}>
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

/** A suggestion: 56pt at least, a leading mark, a title and an optional line under it, a divider below. */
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
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      {leading}
      <View style={styles.flex}>
        <AppText variant={sub ? "itemTitle" : "body"} numberOfLines={titleLines}>
          {title}
        </AppText>
        {sub ? (
          <AppText variant={subVariant} tone="muted" numberOfLines={1}>
            {sub}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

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

/** A host's logo, 40pt, radius 8; their initials on `surface` without one. */
function HostLogo({ host, api }: { host: HostSuggestion; api: ApiClient | null }) {
  const palette = usePalette();
  const uri = api?.assetUrl(host.logoPath);
  const [failed, setFailed] = useState(false);
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.logo, { backgroundColor: palette.surface }]}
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
  api: ApiClient | null;
  now: Date;
  onRecent: (query: string) => void;
  onScene: (category: EventCategory) => void;
  onHost: (host: HostSuggestion) => void;
  onEvent: (event: SheltuhEvent) => void;
}

/** G1: Recent, Scenes, Hosts, Events, each only when it has something. */
export function TypingSuggestions({ term, answered, groups, busy, error, api, now, onRecent, onScene, onHost, onEvent }: TypingProps) {
  const palette = usePalette();
  const nothing =
    answered && !busy && !error && groups.recent.length + groups.scenes.length + groups.hosts.length + groups.events.length === 0;
  const nothingMessage = nothing ? `Nothing matches “${term}”. Try another word.` : null;
  const errorMessage = error ? `Couldn’t search. ${error}` : null;
  // iOS has no live regions: VoiceOver hears these only as announcements.
  useAnnouncement(nothingMessage);
  useAnnouncement(errorMessage);
  return (
    <View testID="search-suggestions" accessibilityState={{ busy }} style={styles.groups}>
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
                leading={<EventImage event={event} uri={api?.assetUrl(event.imageUrl)} size={48} radius={radius.control} />}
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
        <View accessibilityLiveRegion="polite" style={styles.notice}>
          <Icon name="alert" size={20} color={palette.muted} />
          <AppText variant="bodyS" tone="muted" style={styles.flex}>
            {errorMessage}
          </AppText>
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
  onClearRecent: () => void;
  onScene: (category: EventCategory) => void;
  onEvent: (event: SheltuhEvent) => void;
  onRetryComingUp: () => void;
}

const CLEAR_FAILED = "Couldn’t clear recent searches from this phone. Try again.";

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
  return (
    <View style={styles.groups}>
      {recent.length > 0 ? (
        <Group label="Recent" action={{ label: "Clear", accessibilityLabel: "Clear recent searches", onPress: onClearRecent }}>
          <RecentRows recent={recent} onRecent={onRecent} />
        </Group>
      ) : null}
      {clearFailed ? (
        <AppText variant="bodyS" tone="muted" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {CLEAR_FAILED}
        </AppText>
      ) : null}
      <View style={styles.group}>
        <GroupLabel label="Scenes" />
        <SceneOptions name="Scenes" includeAny={false} category={category} onSelect={onScene} />
      </View>
      <View style={styles.group}>
        <GroupLabel label="Coming up" />
        {comingUp.status === "loading" ? (
          <View accessible accessibilityLabel="Loading events" accessibilityState={{ busy: true }} style={styles.placeholderRow}>
            <View style={[styles.placeholderBox, { backgroundColor: palette.surface }]} />
          </View>
        ) : comingUp.status === "error" ? (
          <View style={styles.comingUpError} accessibilityLiveRegion="polite">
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
  logo: { width: 40, height: 40, borderRadius: radius.control, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  notice: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  placeholderRow: { minHeight: 112, paddingVertical: space(2) },
  placeholderBox: { width: 80, height: 80, borderRadius: radius.control },
  comingUpError: { rowGap: space(1), alignItems: "flex-start" },
});
