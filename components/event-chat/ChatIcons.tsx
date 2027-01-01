import type { ReactNode } from "react";

/**
 * The event chat's icons (docs/design/event-chat.md §2.4): the app's drawings on a 24 grid, 1.5 stroke, square caps,
 * miter joins, in the text colour. Decorative: the words beside them (or the button's label) say what they are.
 */
function icon(children: ReactNode, name: string) {
  function Icon({ className = "size-5" }: { className?: string }) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="square"
        strokeLinejoin="miter"
        aria-hidden="true"
        focusable="false"
        className={className}
      >
        {children}
      </svg>
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const ChatIcon = icon(<path d="M3 4h18v13H11l-4 4v-4H3Z" />, "ChatIcon");
export const MoreIcon = icon(
  <g fill="currentColor" stroke="none">
    <rect x="5" y="11" width="2" height="2" />
    <rect x="11" y="11" width="2" height="2" />
    <rect x="17" y="11" width="2" height="2" />
  </g>,
  "MoreIcon",
);
export const FlagIcon = icon(<path d="M5 3v18M5 4h14l-3 4.5 3 4.5H5" />, "FlagIcon");
export const BlockIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m5.6 5.6 12.8 12.8" />
  </>,
  "BlockIcon",
);
export const HideIcon = icon(
  <>
    <path d="M3 12c2-4 5-6 9-6s7 2 9 6c-2 4-5 6-9 6s-7-2-9-6Z" />
    <circle cx="12" cy="12" r="3" />
    <path d="m4 4 16 16" />
  </>,
  "HideIcon",
);
export const EyeIcon = icon(
  <>
    <path d="M3 12c2-4 5-6 9-6s7 2 9 6c-2 4-5 6-9 6s-7-2-9-6Z" />
    <circle cx="12" cy="12" r="3" />
  </>,
  "EyeIcon",
);
export const TrashIcon = icon(<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15" />, "TrashIcon");
export const CopyIcon = icon(<path d="M8 8h12v12H8ZM16 8V4H4v12h4" />, "CopyIcon");
export const RecentIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 3" />
  </>,
  "RecentIcon",
);
export const AlertIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v6M12 16v1" />
  </>,
  "AlertIcon",
);
export const ChevronRightIcon = icon(<path d="m9 6 6 6-6 6" />, "ChevronRightIcon");
export const ChevronDownIcon = icon(<path d="m6 9 6 6 6-6" />, "ChevronDownIcon");
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />, "CloseIcon");
export const RetryIcon = icon(<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />, "RetryIcon");
export const PhotosIcon = icon(
  <>
    <path d="M3 5h18v14H3Z" />
    <circle cx="16" cy="9.5" r="2.5" />
    <path d="m3 17 6-6 5 5 2-2 5 5" />
  </>,
  "PhotosIcon",
);
export const DownloadIcon = icon(<path d="M12 3v12M7 10l5 5 5-5M4 20h16" />, "DownloadIcon");
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />, "PlusIcon");
export const CheckIcon = icon(<path d="m5 12 5 5 9-10" />, "CheckIcon");
export const ChevronLeftIcon = icon(<path d="m15 6-6 6 6 6" />, "ChevronLeftIcon");
