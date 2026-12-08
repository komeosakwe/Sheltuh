import { Image } from "expo-image";
import { Pressable, StyleSheet, View } from "react-native";
import type { HostProfile } from "~/api/events";
import type { OrganiserSocialLinks, SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { AboutText } from "./AboutText";
import { EventRow } from "./EventRow";
import { HostLogo } from "./HostLogo";
import { isHttpsLink, useOpenLink } from "./open-link";
import { isPlainHost } from "./text-links";

/** The order and names of a host's links (the web's SOCIAL_NETWORKS, lib/organiser-profile.ts), named in words. */
const SOCIAL_LABELS: readonly (readonly [keyof OrganiserSocialLinks, string])[] = [
  ["instagram", "Instagram"],
  ["tiktok", "TikTok"],
  ["spotify", "Spotify"],
  ["soundcloud", "SoundCloud"],
  ["youtube", "YouTube"],
  ["facebook", "Facebook"],
  ["x", "X"],
  ["linkedin", "LinkedIn"],
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03" → "Mar 2026"; anything that isn't a year and month is shown as it came, never invented. */
export function memberSinceLabel(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  const month = match ? Number(match[2]) : 0;
  return match && month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${match[1]}` : yearMonth;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;

/** A section's heading as said: "Upcoming, 3 events", "Past, 1 event"; just the name when it's empty. */
export function sectionLabel(name: string, n: number): string {
  return n > 0 ? `${name}, ${count(n, "event", "events")}` : name;
}

/** The one line of facts: "{n} events · {n} followers · Member since Mar 2026", followers only when sent. */
export function hostFacts(profile: Pick<HostProfile, "eventCount" | "followerCount" | "memberSince">): string {
  const facts: string[] = [];
  if (typeof profile.eventCount === "number") facts.push(count(profile.eventCount, "event", "events"));
  if (typeof profile.followerCount === "number") facts.push(count(profile.followerCount, "follower", "followers"));
  if (profile.memberSince) facts.push(`Member since ${memberSinceLabel(profile.memberSince)}`);
  return facts.join(" · ");
}

/** An https address's host (lower case, as written) and path, or null: read by hand, as React Native's URL can't. */
function addressParts(url: string): { host: string; segments: string[] } | null {
  const match = /^https:\/\/([^/?#]*)([^?#]*)/.exec(url);
  if (!match) return null;
  return { host: (match[1] ?? "").toLowerCase(), segments: (match[2] ?? "").split("/").filter(Boolean) };
}

/**
 * The website's host as shown beside "Website" ("www." dropped, as the web's websiteHostname), or null when it isn't
 * a plain ASCII host name (no user name, port, IP address or look-alike letters: see isPlainHost).
 */
export function websiteHost(url: string): string | null {
  const parts = addressParts(url);
  if (!parts || !isPlainHost(parts.host)) return null;
  return parts.host.replace(/^www\./, "") || null;
}

/**
 * The handle in a server-built profile link, as the web's socialHandleFromUrl and displayHandle
 * (lib/organiser-profile.ts) show it: "@name", but "facebook.com/page", "soundcloud.com/name" and
 * "linkedin.com/in/slug"; null for Spotify (an opaque id), a youtube.com/channel/… link, or anything unreadable.
 */
export function socialHandle(network: keyof OrganiserSocialLinks, url: string): string | null {
  const parts = addressParts(url);
  if (!parts) return null;
  const host = parts.host.replace(/^www\./, "");
  const { segments } = parts;
  let handle: string | null;
  try {
    if (host === "open.spotify.com") handle = null;
    else if (host === "youtube.com") handle = segments[0]?.startsWith("@") ? decodeURIComponent(segments[0]).slice(1) || null : null;
    else if (host === "linkedin.com") handle = segments.length >= 2 ? `${decodeURIComponent(segments[0] ?? "")}/${decodeURIComponent(segments[1] ?? "")}` : null;
    else handle = segments[0] ? decodeURIComponent(segments[0]).replace(/^@/, "") || null : null;
  } catch {
    return null;
  }
  if (!handle) return null;
  switch (network) {
    case "facebook":
      return `facebook.com/${handle}`;
    case "soundcloud":
      return `soundcloud.com/${handle}`;
    case "linkedin":
      return `linkedin.com/${handle}`;
    default:
      return `@${handle}`;
  }
}

/** A host's link: its name, where it goes (the website's host or the profile's handle, when readable), and the URL. */
export interface HostLink {
  label: string;
  detail: string | null;
  url: string;
}

/**
 * The host's links that may open: https only, the website first, then each network in order. The website opens
 * only with a plain ASCII host, so where it goes is always shown beside it.
 */
export function hostLinks(profile: Pick<HostProfile, "websiteUrl" | "socialLinks">): HostLink[] {
  const links: HostLink[] = [];
  if (isHttpsLink(profile.websiteUrl)) {
    const host = websiteHost(profile.websiteUrl);
    if (host) links.push({ label: "Website", detail: host, url: profile.websiteUrl });
  }
  for (const [network, label] of SOCIAL_LABELS) {
    const url = profile.socialLinks?.[network];
    if (isHttpsLink(url)) links.push({ label, detail: socialHandle(network, url), url });
  }
  return links;
}

interface Props {
  profile: HostProfile;
  assetUrl: (path: string | undefined) => string | undefined;
  now: Date;
  onEvent: (event: SheltuhEvent) => void;
}

/**
 * A host's page (docs/design/app-fan-b1.md §6.6, F5), lean for B1: the cover and logo, the name, one line of facts,
 * the bio, their links, then Upcoming and Past stacked (no tabs). No Follow (B2), Going stat, handle, tags or video.
 */
export function HostProfileView({ profile, assetUrl, now, onEvent }: Props) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const { open, error } = useOpenLink();
  const cover = assetUrl(profile.coverSmallUrl);
  const facts = hostFacts(profile);
  const links = hostLinks(profile);
  const bio = profile.description.trim();
  const upcoming = profile.upcomingEvents;
  const past = profile.recentEvents;
  return (
    <>
      {cover ? (
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.cover, { backgroundColor: palette.surface }]}
        >
          <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" transition={reducedMotion ? 0 : 150} cachePolicy="disk" />
        </View>
      ) : null}
      <View style={[styles.logo, cover ? styles.logoOverCover : null, { borderColor: palette.background, backgroundColor: palette.background }]}>
        <HostLogo name={profile.displayName} uri={assetUrl(profile.logoUrl)} size={96} />
      </View>
      <AppText variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.name}>
        {profile.displayName}
      </AppText>
      {facts ? (
        <AppText variant="metaM" tone="muted" style={styles.facts}>
          {facts}
        </AppText>
      ) : null}
      {bio ? (
        <View style={styles.bio}>
          <AboutText text={profile.description} />
        </View>
      ) : null}
      {links.length > 0 ? (
        <View style={styles.links}>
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
        {upcoming.length > 0 ? (
          upcoming.map((event, index) => (
            <EventRow key={event.id} event={event} imageUri={assetUrl(event.imageUrl)} now={now} onPress={() => onEvent(event)} last={index === upcoming.length - 1} />
          ))
        ) : (
          <AppText variant="bodyS" tone="muted">
            No upcoming events.
          </AppText>
        )}
      </View>
      {past.length > 0 ? (
        <View style={styles.section}>
          <AppText variant="heading" accessibilityRole="header" accessibilityLabel={sectionLabel("Past", past.length)} style={styles.sectionHead}>
            Past
          </AppText>
          {past.map((event, index) => (
            <EventRow key={event.id} event={event} imageUri={assetUrl(event.imageUrl)} now={now} onPress={() => onEvent(event)} last={index === past.length - 1} />
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  cover: { width: "100%", aspectRatio: 7 / 2, minHeight: 176, borderRadius: radius.card, overflow: "hidden" },
  // The 4pt ring in the page's own black, so the logo reads apart from the cover it overlaps.
  logo: { alignSelf: "flex-start" },
  logoOverCover: { marginTop: -(48 + 4), marginLeft: space(2) - 4, borderWidth: 4, borderRadius: radius.control + 4, overflow: "hidden" },
  name: { marginTop: space(2) },
  facts: { marginTop: space(1) },
  bio: { marginTop: space(2) },
  links: { marginTop: space(2) },
  // Side padding, so the pressed fill doesn't touch the words or the icon.
  link: { minHeight: 48, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingHorizontal: space(1), borderBottomWidth: 1 },
  linkText: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space(1) },
  linkDetail: { flexShrink: 1 },
  linkError: { marginTop: space(1) },
  section: { marginTop: space(4) },
  sectionHead: { flexDirection: "row", alignItems: "baseline", columnGap: space(1), marginBottom: space(1) },
});
