import { Image } from "expo-image";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { HostProfile } from "~/api/events";
import { EVENT_CATEGORIES, type EventCategory, type OrganiserSocialLinks, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { thumbRadius } from "~/ui/fan-look";
import { IMAGE_CACHE, imageFade } from "~/ui/image-cache";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { AboutText } from "./AboutText";
import { HostLogo } from "./HostLogo";
import { countLabel, HostSections, type HostLink } from "./HostSections";
import { isHttpsLink } from "./open-link";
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

/**
 * "2026-03" → "Mar 2026", joined by a no-break space so the year never wraps alone; anything that isn't a year and
 * month is shown as it came, never invented.
 */
export function memberSinceLabel(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  const month = match ? Number(match[2]) : 0;
  return match && month >= 1 && month <= 12 ? `${MONTHS[month - 1]}\u00a0${match[1]}` : yearMonth;
}

/** The one line of facts: "{n} events · {n} followers · Member since Mar 2026", followers only when sent. */
export function hostFacts(profile: Pick<HostProfile, "eventCount" | "followerCount" | "memberSince">): string {
  const facts: string[] = [];
  if (typeof profile.eventCount === "number") facts.push(countLabel(profile.eventCount, "event", "events"));
  if (typeof profile.followerCount === "number") facts.push(countLabel(profile.followerCount, "follower", "followers"));
  if (profile.memberSince) facts.push(`Member since ${memberSinceLabel(profile.memberSince)}`);
  return facts.join(" · ");
}

/** The host's scenes, by their labels, as one line ("Live music · Art"); empty with none. */
export function hostScenes(categories: readonly EventCategory[]): string {
  return categories.map((category) => EVENT_CATEGORIES.find((known) => known.value === category)?.label ?? category).join(" · ");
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

/**
 * The host's links that may open: https only, each network in order (Instagram first), then the website, as on the web. The website opens
 * only with a plain ASCII host, so where it goes is always shown beside it.
 */
export function hostLinks(profile: Pick<HostProfile, "websiteUrl" | "socialLinks">): HostLink[] {
  const links: HostLink[] = [];
  for (const [network, label] of SOCIAL_LABELS) {
    const url = profile.socialLinks?.[network];
    if (isHttpsLink(url)) links.push({ label, detail: socialHandle(network, url), url });
  }
  if (isHttpsLink(profile.websiteUrl)) {
    const host = websiteHost(profile.websiteUrl);
    if (host) links.push({ label: "Website", detail: host, url: profile.websiteUrl });
  }
  return links;
}

interface Props {
  profile: HostProfile;
  assetUrl: (path: string | undefined) => string | undefined;
  now: Date;
  onEvent: (event: SheltuhEvent) => void;
  /** Follow and Share (HostActions), 24 under the bio (or the facts without one). */
  actions?: ReactNode;
}

const LOGO_SIZE = 96;
/** The ring in the page's own black around a logo over the cover, so it reads apart from the cover. */
const LOGO_RING = 4;

/**
 * A host's page (docs/design/app-fan-b1.md §6.6, F5), lean for B1: the cover and logo, the name, one line of facts
 * and the bio, then their links and events as FanLook.hostSections says (HostSections: the Figma's Upcoming / Past /
 * About tabs, or stacked). Follow and Share sit under the bio (`actions`). No Going stat, handle, tags or video.
 */
export function HostProfileView({ profile, assetUrl, now, onEvent, actions }: Props) {
  const palette = usePalette();
  const look = useFanLook();
  const reducedMotion = useReducedMotion();
  const cover = assetUrl(profile.coverSmallUrl);
  const facts = hostFacts(profile);
  // App v8 HP1's mono line under the bio's facts: the host's scenes ("Live music · Art").
  const scenes = hostScenes(profile.categories);
  const bio = profile.description.trim();
  return (
    <>
      {cover ? (
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.cover, { backgroundColor: palette.surface }]}
        >
          <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" transition={imageFade(reducedMotion)} cachePolicy={IMAGE_CACHE} />
        </View>
      ) : null}
      <View
        style={[
          styles.logo,
          cover ? [styles.logoOverCover, { borderRadius: thumbRadius(look, LOGO_SIZE) + LOGO_RING }] : null,
          { borderColor: palette.background, backgroundColor: palette.background },
        ]}
      >
        <HostLogo name={profile.displayName} uri={assetUrl(profile.logoUrl)} size={LOGO_SIZE} />
      </View>
      <AppText variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.name}>
        {profile.displayName}
      </AppText>
      {facts ? (
        <AppText variant="fMonoRegular" tone="muted" style={styles.facts}>
          {facts}
        </AppText>
      ) : null}
      {scenes ? (
        <AppText variant="fMonoRegular" tone="muted" style={styles.scenes}>
          {scenes}
        </AppText>
      ) : null}
      {bio ? (
        <View style={styles.bio}>
          <AboutText text={profile.description} />
        </View>
      ) : null}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
      <HostSections
        links={hostLinks(profile)}
        upcoming={profile.upcomingEvents}
        past={profile.recentEvents}
        assetUrl={assetUrl}
        now={now}
        onEvent={onEvent}
      />
    </>
  );
}

const styles = StyleSheet.create({
  cover: { width: "100%", aspectRatio: 7 / 2, minHeight: 176, borderRadius: radius.card, overflow: "hidden" },
  logo: { alignSelf: "flex-start" },
  // Overlapping the cover's bottom-left by half the logo, 16 in from the left.
  logoOverCover: { marginTop: -(LOGO_SIZE / 2 + LOGO_RING), marginLeft: space(2) - LOGO_RING, borderWidth: LOGO_RING, overflow: "hidden" },
  name: { marginTop: space(2) },
  facts: { marginTop: space(1) },
  scenes: { marginTop: space(0.5) },
  bio: { marginTop: space(2) },
  actions: { marginTop: space(3) },
});
