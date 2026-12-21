import { File, Paths } from "expo-file-system";
import { Share } from "react-native";
import { siteUrl } from "~/ui/legal";

/**
 * E5 "You’re going."'s sharing (App v8): the event's "I’m going." story card and its calendar entry, both the site's own
 * public pages (app/events/[slug]/story-card and calendar.ics: no account, nothing about the buyer in them).
 */

/** The story card, 1080 by 1920 (the web's GET /events/{slug}/story-card?format=story, a JPEG). */
export function storyCardUrl(slug: string): string {
  return siteUrl(`/events/${encodeURIComponent(slug)}/story-card?format=story`);
}

/** The event as a calendar file (the web's GET /events/{slug}/calendar.ics). */
export function calendarUrl(slug: string): string {
  return siteUrl(`/events/${encodeURIComponent(slug)}/calendar.ics`);
}

/** The card's file in the app's cache: one per event, replaced each time (the slug, made safe for a file name). */
export function storyCardFileName(slug: string): string {
  return `story-card-${slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 80)}.jpg`;
}

/**
 * "Share to story": on iOS, the card is downloaded into the app's cache and handed to the share sheet as an image (so
 * Instagram and the rest take it as a story). React Native's share sheet takes no file on Android, so there it shares
 * the event's link (`fallback`). Rejects when the card couldn't be fetched or the sheet wouldn't open.
 */
export async function shareStoryCard(input: { slug: string; os: string; fallback: { message: string } | { message: string; url: string } }): Promise<void> {
  if (input.os !== "ios") {
    await Share.share(input.fallback);
    return;
  }
  const file = await File.downloadFileAsync(storyCardUrl(input.slug), new File(Paths.cache, storyCardFileName(input.slug)), { idempotent: true });
  await Share.share({ url: file.uri });
}
