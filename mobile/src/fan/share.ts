import { Platform, Share } from "react-native";
import type { ApiClient } from "~/api/client";
import { recordShare } from "~/api/events";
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

function content(message: string, url: string, os: ShareOs): ShareContent {
  return os === "ios" ? { message, url } : { message: `${message}\n${url}` };
}

/** "{title} · {date}, {time}{zone} · {venue}", as the web's ShareButton says it. */
export function eventShareMessage(event: SheltuhEvent): string {
  const zone = eventZone(event.timeZone);
  const when = `${formatEventDateShort(event.startsAt, zone)}, ${formatEventTime(event.startsAt, zone)}${zoneSuffix(event.timeZone, event.state)}`;
  return [event.title, when, event.venueName.trim()].filter(Boolean).join(" · ");
}

/** An event's share sheet: `origin` is the site's (https://sheltuh.com.au). */
export function eventShareContent(event: SheltuhEvent, origin: string, os: ShareOs = Platform.OS): ShareContent {
  return content(eventShareMessage(event), publicEventUrl(event.slug, origin), os);
}

/** A host's share sheet: "{name} on Sheltüh" and their page (the web's organiserPageLink). */
export function hostShareContent(host: { organiserId: string; displayName: string }, origin: string, os: ShareOs = Platform.OS): ShareContent {
  return content(`${host.displayName} on Sheltüh`, organiserPageLink(origin.replace(/\/+$/, ""), host.organiserId), os);
}

/**
 * Opens the system share sheet. Resolves whether it was shared (true) or dismissed (false); a sheet the system
 * couldn't open rejects, for the caller to say so. Android can't tell: it always says shared.
 */
export async function openShareSheet(shared: ShareContent): Promise<boolean> {
  const result = await Share.share(shared);
  return result?.action === Share.sharedAction;
}

/**
 * An event's Share: the share sheet, and once it says it was used, the share counted (`app_share`, docs/architecture.md
 * "Share counts": how, never who). The count is fire-and-forget: never waited on, never shown if it fails, and
 * nothing without an API client. Rejects as openShareSheet does.
 */
export async function shareEvent(api: ApiClient | null, event: SheltuhEvent, origin: string, os: ShareOs = Platform.OS): Promise<void> {
  const used = await openShareSheet(eventShareContent(event, origin, os));
  if (used && api) recordShare(api, event.id, "app_share").catch(() => undefined);
}

/** Said when the system share sheet wouldn't open. */
export const SHARE_FAILED_MESSAGE = "Couldn’t open sharing. Try again.";
