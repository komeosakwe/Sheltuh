import { Platform, Share } from "react-native";
import {
  eventZone,
  formatEventDateShort,
  formatEventTime,
  organiserPageLink,
  publicEventUrl,
  zoneSuffix,
  type SheltuhEvent,
} from "~/shared";

/**
 * What the share sheet gets (plan §2.4): iOS takes the link on its own (`url`) beside the words; Android has no
 * `url`, so the link goes at the end of the message. The link is always the page's public address, never with the
 * tracking code the app was opened with (one buyer's attribution isn't passed on to whoever they share it with).
 */
export type ShareContent = { message: string; url: string } | { message: string };

export type ShareOs = typeof Platform.OS;

/** The event fields a share needs (the checkout's draft has these, not the whole event). */
export type SharedEvent = Pick<SheltuhEvent, "slug" | "title" | "startsAt" | "timeZone" | "state" | "venueName">;

function content(message: string, url: string, os: ShareOs): ShareContent {
  return os === "ios" ? { message, url } : { message: `${message}\n${url}` };
}

/** "{title} · {date}, {time}{zone} · {venue}", as the web's ShareButton says it. */
export function eventShareMessage(event: SharedEvent): string {
  const zone = eventZone(event.timeZone);
  const when = `${formatEventDateShort(event.startsAt, zone)}, ${formatEventTime(event.startsAt, zone)}${zoneSuffix(event.timeZone, event.state)}`;
  return [event.title, when, event.venueName.trim()].filter(Boolean).join(" · ");
}

/** An event's share sheet: `origin` is the site's (https://sheltuh.com.au). */
export function eventShareContent(event: SharedEvent, origin: string, os: ShareOs = Platform.OS): ShareContent {
  return content(eventShareMessage(event), publicEventUrl(event.slug, origin), os);
}

/** A host's share sheet: "{name} on Sheltüh" and their page (the web's organiserPageLink). */
export function hostShareContent(host: { organiserId: string; displayName: string }, origin: string, os: ShareOs = Platform.OS): ShareContent {
  return content(`${host.displayName} on Sheltüh`, organiserPageLink(origin.replace(/\/+$/, ""), host.organiserId), os);
}

/** A member's own profile: "{name} on Sheltüh" and its page, which signed-in members can open while it's shown. */
export function memberShareContent(member: { profileId: string; displayName: string }, origin: string, os: ShareOs = Platform.OS): ShareContent {
  return content(`${member.displayName} on Sheltüh`, `${origin.replace(/\/+$/, "")}/members/${encodeURIComponent(member.profileId)}`, os);
}

/**
 * Opens the system share sheet. Resolves whether it was shared or dismissed; a sheet the system couldn't open
 * rejects, for the caller to say so.
 */
export async function openShareSheet(shared: ShareContent): Promise<void> {
  await Share.share(shared);
}

/** Said when the system share sheet wouldn't open. */
export const SHARE_FAILED_MESSAGE = "Couldn’t open sharing. Try again.";
