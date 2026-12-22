"use client";

import MemberAvatar from "@/components/members/MemberAvatar";
import type { NavAccount } from "./useNavAccount";

const PLACEHOLDER = { nav: "size-10", card: "size-12" } as const;

/**
 * The account's round avatar: the header's avatar button and the avatar menu (40px, `nav`), and the
 * phone drawer (48px, `card`), navigation-search.md §4.1 and §5.16 and Latte's 1201 frames: the
 * profile's 96px photo (`avatarThumbUrl`, from the profile already loaded for the page), fetched with
 * the bearer token once it's on screen (`lazy`). So the header's loads as soon as the desktop row
 * shows, without opening the menu, and never on a phone, where that row is display:none; the
 * menu's and the drawer's only once they're open (a closed popover is never in view). With no
 * photo (none set, still loading, or the fetch failed) it's the board's cream circle, never
 * initials. Decorative: the button's or the name's label is what's read.
 */
export default function AccountAvatar({ account, size }: { account: NavAccount; size: keyof typeof PLACEHOLDER }) {
  if (account.profile === undefined) {
    return <span aria-hidden="true" data-avatar-placeholder="" className={`${PLACEHOLDER[size]} shrink-0 rounded-full bg-avatar-placeholder`} />;
  }
  return (
    <MemberAvatar
      name={account.name}
      url={account.profile?.avatarThumbUrl}
      getToken={account.auth.getAccessToken}
      size={size}
      lazy
      fallback="placeholder"
    />
  );
}
