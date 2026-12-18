/**
 * "Going with friends?": a ready-written invite to the event, opened in
 * WhatsApp, the phone's messages app or the mail app. Nothing is sent by
 * Sheltüh and nobody's address is involved: the reader picks who to send it
 * to in their own app. The invite names only the event and links to its
 * public page. Shared by the emails (lib/server/share-email.ts) and the
 * ticket page's More ways (components/share/ShareStoryBox.tsx), so they say the same.
 */

/** The invite: "I've got tickets to {title} ({date}). Come with me? {link}". */
export function inviteText(title: string, date: string, link: string): string {
  const when = date ? ` (${date})` : "";
  return `I've got tickets to ${title}${when}. Come with me? ${link}`;
}

export interface TellAFriendLink {
  label: string;
  href: string;
}

/** WhatsApp, Messages (the `sms:` form iOS and Android both read) and email, each with the invite filled in. */
export function tellAFriendLinks(title: string, date: string, link: string): TellAFriendLink[] {
  const message = inviteText(title, date, link);
  const body = encodeURIComponent(message);
  return [
    { label: "WhatsApp", href: `https://wa.me/?text=${body}` },
    { label: "Messages", href: `sms:?&body=${body}` },
    { label: "Email", href: `mailto:?subject=${encodeURIComponent(`Come to ${title}?`)}&body=${body}` },
  ];
}
