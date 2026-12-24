import type { TellAFriendLink } from "@/lib/tell-a-friend";
import { kitTellAFriend } from "./email-kit";

/**
 * "Tell a friend" in the emails a ticket holder gets (the ticket email and the
 * day-before reminder): three plain links that open a ready-written invite in
 * WhatsApp, the phone's messages app or the mail app. Nothing is sent by
 * Sheltüh and nobody's address is involved: the reader picks who to send it
 * to in their own app. The invite names only the event and links to its
 * public page.
 */

/** The event's public page. */
export function eventPublicLink(siteUrl: string, slug: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/events/${encodeURIComponent(slug)}`;
}

// The invite and its links are shared with the ticket page (lib/tell-a-friend.ts).
export { inviteText, tellAFriendLinks, type TellAFriendLink } from "@/lib/tell-a-friend";

/**
 * The HTML block: the owner's "tell a friend to tell a friend." line with a link each under it (kitTellAFriend in
 * ./email-kit: a cream box with the links as outlined chips). The ticket email
 * builds its own (with a "Share page" chip); nothing else uses this yet.
 */
export function tellAFriendHtml(links: readonly TellAFriendLink[]): string {
  return kitTellAFriend(links);
}
