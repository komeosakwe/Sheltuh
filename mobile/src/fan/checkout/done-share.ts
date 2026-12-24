import { File, Paths } from "expo-file-system";
import { Share } from "react-native";
import { metaAppId, metaEnv } from "~/config/env";
import { siteUrl } from "~/ui/legal";
import { instagramStories } from "../../../modules/instagram-stories";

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

/** Where "Share to story" ended up: Instagram's story composer with the card in it, or the phone's share sheet. */
export type StoryShared = "instagram" | "sheet";

async function downloadCard(slug: string): Promise<File> {
  return File.downloadFileAsync(storyCardUrl(slug), new File(Paths.cache, storyCardFileName(slug)), { idempotent: true });
}

/** The card, straight into Instagram's story composer; false when it couldn't be (not installed, or it refused). */
async function openInstagram(card: File, os: string, appId: string): Promise<boolean> {
  try {
    // Android's other apps read a content:// address only; the module lets Instagram read this one.
    return (await instagramStories()?.shareBackgroundImage(os === "android" ? card.contentUri : card.uri, appId)) === true;
  } catch {
    return false;
  }
}

/**
 * "Share to story": Instagram's story composer opens with the card already placed (Meta's "Sharing to Stories",
 * modules/instagram-stories). That needs the native module (never in Expo Go), the Meta app's ID
 * (EXPO_PUBLIC_META_APP_ID) and Instagram on the phone. Without any of them, the phone's share sheet: on iOS with the
 * card as an image (so Instagram and the rest take it as a story); React Native's takes no file on Android, so there
 * it's the event's link (`fallback`). Rejects when the card couldn't be fetched on iOS, or the sheet wouldn't open.
 *
 * The event's link isn't copied along with it: on iOS the card travels on the clipboard, which a link would replace.
 */
export async function shareStoryCard(input: { slug: string; os: string; fallback: { message: string } | { message: string; url: string } }): Promise<StoryShared> {
  const appId = instagramStories() ? metaAppId(metaEnv.appId) : null;
  if (input.os === "ios") {
    const card = await downloadCard(input.slug);
    if (appId && (await openInstagram(card, input.os, appId))) return "instagram";
    await Share.share({ url: card.uri });
    return "sheet";
  }
  const card = appId ? await downloadCard(input.slug).catch(() => null) : null;
  if (card && appId && (await openInstagram(card, input.os, appId))) return "instagram";
  await Share.share(input.fallback);
  return "sheet";
}
