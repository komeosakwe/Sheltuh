import type { ReactNode } from "react";

/**
 * The admin console's line icons (Latte's "05 · Admin console" frames), drawn as inline SVG on a
 * 24 grid with one 1.75 stroke in the text colour, like the dashboard's (components/dashboard/ui/icons.tsx,
 * where the shared ones come from; these are the admin's own). Always decorative (aria-hidden): the
 * label beside the icon, or the control's own name, carries the meaning.
 */
function icon(paths: ReactNode, displayName: string) {
  function Icon({ className = "size-6" }: { className?: string }) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`shrink-0 ${className}`.trim()}
      >
        {paths}
      </svg>
    );
  }
  Icon.displayName = displayName;
  return Icon;
}

export const FlagIcon = icon(<path d="M5 21V4m0 0h11l-2 4 2 4H5" />, "FlagIcon");
export const MailIcon = icon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="1.5" />
    <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
  </>,
  "MailIcon",
);
export const TrendIcon = icon(<path d="m3 17 6-6 4 4 8-8m0 0h-5m5 0v5" />, "TrendIcon");
export const InviteIcon = icon(
  <>
    <circle cx="10" cy="8" r="4" />
    <path d="M3 21a7 7 0 0 1 12.5-4.3M19 14v6m-3-3h6" />
  </>,
  "InviteIcon",
);
export const SearchIcon = icon(
  <>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="m15.5 15.5 5 5" />
  </>,
  "SearchIcon",
);
export const ArrowRightIcon = icon(<path d="M4 12h15m-6-6 6 6-6 6" />, "ArrowRightIcon");
export const SendIcon = icon(<path d="M21 3 3 10.5l7 2.5 2.5 7zM21 3l-11 10" />, "SendIcon");
/** A table heading that sorts, before it does. */
export const SortIcon = icon(<path d="m8 9 4-4 4 4M8 15l4 4 4-4" />, "SortIcon");
export const MenuIcon = icon(<path d="M4 7h16M4 12h16M4 17h16" />, "MenuIcon");

export const LinkIcon = icon(
  <>
    <path d="M10 14a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
    <path d="M14 10a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
  </>,
  "LinkIcon",
);
