import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { onePerGroup, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { brand, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { EventRow } from "./EventRow";
import { useOpenLink } from "./open-link";

/** A host's link: its name, where it goes (the website's host or the profile's handle, when readable), and the URL. */
export interface HostLink {
  label: string;
  detail: string | null;
  url: string;
}

/** "1 event", "1,200 followers". */
export const countLabel = (n: number, one: string, many: string) => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;

/** A section's or tab's name as said: "Upcoming, 3 events", "Past, 1 event"; just the name when it's empty. */
export function sectionLabel(name: string, n: number): string {
  return n > 0 ? `${name}, ${countLabel(n, "event", "events")}` : name;
}

/** A tab's name as shown (F5): "Upcoming · 3"; just the name when it's empty. */
export function tabTitle(name: string, n: number | null): string {
  return n !== null && n > 0 ? `${name} · ${n.toLocaleString("en-AU")}` : name;
}

interface Props {
  links: HostLink[];
  upcoming: SheltuhEvent[];
  past: SheltuhEvent[];
  assetUrl: (path: string | undefined) => string | undefined;
  now: Date;
  onEvent: (event: SheltuhEvent) => void;
}

/**
 * The host page's links and events (docs/design/app-fan-b1.md §6.6, §9 #9), as FanLook.hostSections in scope says:
 * the Figma's tabs (Upcoming, Past, About), or the links then Upcoming and Past stacked. Upcoming has one row for an
 * event with several dates, counted once; each past date keeps its own.
 */
export function HostSections({ upcoming, ...rest }: Props) {
  const look = useFanLook();
  const props = { ...rest, upcoming: onePerGroup(upcoming, rest.now) };
  return look.hostSections === "tabs" ? <HostTabs {...props} /> : <HostStacked {...props} />;
}

function HostStacked({ links, upcoming, past, assetUrl, now, onEvent }: Props) {
  return (
    <>
      {links.length > 0 ? (
        <View style={styles.links}>
          <HostLinks links={links} />
        </View>
      ) : null}
      <View style={styles.section}>
        <View style={styles.sectionHead} accessible accessibilityRole="header" accessibilityLabel={sectionLabel("Upcoming", upcoming.length)}>
          <AppText variant="heading">Upcoming</AppText>
          {upcoming.length > 0 ? (
            <AppText variant="metaM" tone="muted">
              {String(upcoming.length)}
            </AppText>
          ) : null}
        </View>
        <EventRows events={upcoming} empty="No upcoming events." assetUrl={assetUrl} now={now} onEvent={onEvent} />
      </View>
      {past.length > 0 ? (
        <View style={styles.section}>
          <AppText variant="heading" accessibilityRole="header" accessibilityLabel={sectionLabel("Past", past.length)} style={styles.sectionHead}>
            Past
          </AppText>
          <EventRows events={past} empty="" assetUrl={assetUrl} now={now} onEvent={onEvent} />
        </View>
      ) : null}
    </>
  );
}

type HostTab = "upcoming" | "past" | "about";

/**
 * F5's tabs: Upcoming and Past always (each says when it's empty), About (the links) only when there are links.
 * Each tab is 48pt tall, a "tab" with its name and selected state; the selected one is white over an orange
 * underline, the others muted. Upcoming is selected at first.
 */
function HostTabs({ links, upcoming, past, assetUrl, now, onEvent }: Props) {
  const palette = usePalette();
  const [chosen, setChosen] = useState<HostTab>("upcoming");
  const tabs: { key: HostTab; name: string; count: number | null }[] = [
    { key: "upcoming", name: "Upcoming", count: upcoming.length },
    { key: "past", name: "Past", count: past.length },
  ];
  if (links.length > 0) tabs.push({ key: "about", name: "About", count: null });
  // About gone on a refresh (the host removed their links): back to Upcoming.
  const selected = tabs.some((tab) => tab.key === chosen) ? chosen : "upcoming";
  return (
    <>
      <View testID="host-tabs" accessibilityRole="tablist" style={[styles.tabList, { borderBottomColor: palette.surfaceBorder }]}>
        {tabs.map((tab) => {
          const isSelected = tab.key === selected;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={tab.count === null ? tab.name : sectionLabel(tab.name, tab.count)}
              accessibilityState={{ selected: isSelected }}
              onPress={() => setChosen(tab.key)}
              style={({ pressed }) => [styles.tab, pressed && { backgroundColor: palette.hover }]}
            >
              <AppText variant="label" tone={isSelected ? "foreground" : "muted"} style={styles.tabLabel}>
                {tabTitle(tab.name, tab.count)}
              </AppText>
              {isSelected ? <View testID="host-tab-underline" style={styles.underline} /> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.panel}>
        {selected === "upcoming" ? (
          <EventRows events={upcoming} empty="No upcoming events." assetUrl={assetUrl} now={now} onEvent={onEvent} />
        ) : selected === "past" ? (
          <EventRows events={past} empty="No past events." assetUrl={assetUrl} now={now} onEvent={onEvent} />
        ) : (
          <HostLinks links={links} />
        )}
      </View>
    </>
  );
}

function EventRows({ events, empty, assetUrl, now, onEvent }: { events: SheltuhEvent[]; empty: string } & Pick<Props, "assetUrl" | "now" | "onEvent">) {
  if (events.length === 0) {
    return empty ? (
      <AppText variant="bodyS" tone="muted" style={styles.empty}>
        {empty}
      </AppText>
    ) : null;
  }
  return (
    <>
      {events.map((event, index) => (
        <EventRow key={event.id} event={event} imageUri={assetUrl(event.imageUrl)} now={now} onPress={() => onEvent(event)} last={index === events.length - 1} />
      ))}
    </>
  );
}

/** The host's links, each a row that opens in the in-app browser; a failure to open is shown and said. */
function HostLinks({ links }: { links: HostLink[] }) {
  const palette = usePalette();
  const { open, error } = useOpenLink();
  return (
    <View>
      {links.map((link) => (
        <Pressable
          key={link.label}
          accessibilityRole="link"
          // The whole name, as the web's aria-label: "Instagram: @name".
          accessibilityLabel={link.detail ? `${link.label}: ${link.detail}` : link.label}
          accessibilityHint="Opens in a browser"
          onPress={() => open(link.url)}
          style={({ pressed }) => [styles.link, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
        >
          <View style={styles.linkText}>
            <AppText>{link.label}</AppText>
            {link.detail ? (
              <AppText tone="muted" style={styles.linkDetail}>
                {link.detail}
              </AppText>
            ) : null}
          </View>
          <Icon name="external" size={20} color={palette.foreground} />
        </Pressable>
      ))}
      {error ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.linkError}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  links: { marginTop: space(2) },
  // Side padding, so the pressed fill doesn't touch the words or the icon.
  link: { minHeight: 48, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingHorizontal: space(1), borderBottomWidth: 1 },
  linkText: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space(1) },
  linkDetail: { flexShrink: 1 },
  linkError: { marginTop: space(1) },
  section: { marginTop: space(4) },
  sectionHead: { flexDirection: "row", alignItems: "baseline", columnGap: space(1), marginBottom: space(1) },
  tabList: { flexDirection: "row", marginTop: space(3), borderBottomWidth: 1 },
  // Equal thirds (halves without About); a long name at a large text size wraps inside its tab.
  tab: { flex: 1, minHeight: TARGET_MIN, justifyContent: "center", alignItems: "center", paddingHorizontal: space(1), paddingVertical: space(1.5) },
  tabLabel: { textAlign: "center" },
  // The selected tab's orange underline (F5), over the list's bottom line: a mark, not text (6.18:1 on black).
  underline: { position: "absolute", left: 0, right: 0, bottom: -1, height: 2, backgroundColor: brand.signal },
  panel: { marginTop: space(1) },
  empty: { paddingVertical: space(2) },
});
