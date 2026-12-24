import { Pressable, StyleSheet, Text, View } from "react-native";
import { playlistProviderName, type EventSection } from "~/shared";
import { usePalette } from "~/theme/palette";
import { figma, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { websiteHost } from "./HostProfile";
import type { HostLink } from "./HostSections";
import { LinkRows, RowText, RuledRows } from "./LinkRows";
import { isHttpsLink, useOpenLink } from "./open-link";

/** The fixed headings, the web's (components/events/EventSections.tsx); a section of the host's own has its title. */
const TITLES = { links: "Links", lineup: "Lineup", playlist: "Playlist" } as const;

/**
 * The site a section's link goes to ("bandcamp.com"), or null for one the API would have refused (not https, a user
 * name, a port, an IP address): that one isn't shown.
 */
export function sectionLinkHost(url: string): string | null {
  return isHttpsLink(url) ? websiteHost(url) : null;
}

/**
 * The playlist's site by name ("Spotify"), or null for any site but the ones the API takes. Asked by the host alone:
 * React Native's URL reads "https://www.youtube.com/@name" as a user name at the host "name".
 */
export function playlistSite(url: string): string | null {
  const host = sectionLinkHost(url);
  return host ? playlistProviderName(`https://${host}`) : null;
}

type Shown =
  | { type: "links"; title: string; links: HostLink[] }
  | { type: "lineup"; title: string; items: Extract<EventSection, { type: "lineup" }>["items"] }
  | { type: "playlist"; title: string; url: string; site: string }
  | { type: "custom"; title: string; body: string };

/** What there is to show, in the host's order: a section with nothing left in it is dropped, heading and all. */
export function shownSections(sections: readonly EventSection[] | undefined): Shown[] {
  return (sections ?? []).flatMap((section): Shown[] => {
    switch (section.type) {
      case "links": {
        const links = section.items.flatMap(({ label, url }): HostLink[] => {
          const detail = sectionLinkHost(url);
          return detail && label.trim() ? [{ label, detail, url }] : [];
        });
        return links.length > 0 ? [{ type: "links", title: TITLES.links, links }] : [];
      }
      case "lineup": {
        const items = section.items.filter((item) => item.name.trim());
        return items.length > 0 ? [{ type: "lineup", title: TITLES.lineup, items }] : [];
      }
      case "playlist": {
        const site = playlistSite(section.url);
        return site ? [{ type: "playlist", title: TITLES.playlist, url: section.url, site }] : [];
      }
      case "custom":
        return section.title.trim() && section.body.trim() ? [{ type: "custom", title: section.title, body: section.body }] : [];
      default:
        // A kind this version of the app doesn't know: left out.
        return [];
    }
  });
}

/**
 * The host's own sections under About (the web's EventSections): links, a lineup, a playlist and sections of their
 * own, in their order. Plain text throughout; links and the playlist open in the in-app browser. Nothing without any.
 * `soft`: as the page's About.
 */
export function EventSections({ sections, soft }: { sections: readonly EventSection[] | undefined; soft: "light" | "muted" }) {
  return shownSections(sections).map((section, index) => (
    <View key={`${index}-${section.type}`} testID="event-section" style={styles.section}>
      {/* The host's own title can run to two lines: the same size on the looser line. */}
      <AppText variant={section.type === "custom" ? "fTitleM" : "fTitleAbout"} accessibilityRole="header">
        {section.title}
      </AppText>
      <Body section={section} soft={soft} />
    </View>
  ));
}

function Body({ section, soft }: { section: Shown; soft: "light" | "muted" }) {
  const palette = usePalette();
  switch (section.type) {
    case "links":
      return <LinkRows links={section.links} />;
    case "lineup":
      return (
        <RuledRows>
          {section.items.map((item, index) => (
            <View key={index} accessible accessibilityLabel={item.detail ? `${item.name}, ${item.detail}` : item.name}>
              <RowText name={item.name} detail={item.detail} />
            </View>
          ))}
        </RuledRows>
      );
    case "playlist":
      return <Playlist url={section.url} site={section.site} />;
    case "custom":
      return (
        <AppText variant="fBodyM" style={{ color: soft === "light" ? figma.soft : palette.muted }}>
          {section.body}
        </AppText>
      );
  }
}

/** "Listen on Spotify →": out to the playlist, never a player on the page. */
function Playlist({ url, site }: { url: string; site: string }) {
  const { open, error } = useOpenLink();
  return (
    <View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Listen on ${site}`}
        accessibilityHint="Opens in a browser"
        onPress={() => open(url)}
        style={({ pressed }) => [styles.playlist, pressed && styles.pressed]}
      >
        <AppText variant="fBodyM">
          <Text style={styles.underline}>{`Listen on ${site}`}</Text> →
        </AppText>
      </Pressable>
      {error ? (
        <AppText variant="fBodyS" tone="danger" accessibilityRole="alert">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1) },
  // 48 to touch, taking about the line's own height on the page.
  playlist: { minHeight: TARGET_MIN, justifyContent: "center", alignSelf: "flex-start", marginVertical: -space(1) },
  underline: { textDecorationLine: "underline" },
  pressed: { opacity: 0.6 },
});
