import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

export type IconName =
  | "scene"
  | "search"
  | "post"
  | "saved"
  | "savedFilled"
  | "me"
  | "meFilled"
  | "sceneFilled"
  | "back"
  | "chevronLeft"
  | "chevronRight"
  | "chevronRow"
  | "chevronDown"
  | "close"
  | "share"
  | "filter"
  | "recent"
  | "copy"
  | "map"
  | "directions"
  | "external"
  | "check"
  | "alert"
  | "minus"
  | "plus"
  | "more"
  | "ticket"
  | "wallet"
  | "calendar"
  | "beenTo"
  | "mail"
  | "edit"
  | "host"
  | "account"
  | "privacy"
  | "bell"
  | "help"
  | "logOut"
  | "offline"
  | "grid"
  | "locate"
  | "receipt"
  | "refund"
  | "cancel"
  | "flag"
  | "chat"
  | "block"
  | "hide"
  | "eye"
  | "trash"
  | "photos"
  | "download";

interface Drawing {
  /** The drawing's grid: Latte's icons are drawn on 24 (the tab bar's and the large icon buttons'), 20 or 18. */
  grid: 18 | 20 | 24;
  width: number;
  paths: string[];
  /** Filled shapes (the ⋯ dots), not strokes. */
  fill?: boolean;
  /** Its closed shapes are filled as well as stroked (the open tab, a saved heart). */
  solid?: boolean;
}

const HEART_24 =
  "M12 19.5C12 19.5 5 15.2 5 9.8C5.01 8.99 5.28 8.2 5.76 7.55C6.24 6.9 6.91 6.41 7.68 6.16C8.45 5.91 9.28 5.9 10.05 6.14C10.83 6.38 11.51 6.86 12 7.5C12.49 6.86 13.17 6.38 13.95 6.14C14.72 5.9 15.55 5.91 16.32 6.16C17.09 6.41 17.76 6.9 18.24 7.55C18.72 8.2 18.99 8.99 19 9.8C19 15.2 12 19.5 12 19.5Z";
const MAP_20 = "M12.5 5.5L7.5 3.5L3 5V16L7.5 14.5M7.5 3.5V14.5M7.5 14.5L12.5 16.5L17 15V4L12.5 5.5M12.5 5.5V16.5";

/** Latte's App v8 icon set (the Figma's `App / Icon 20` and the tab bar's 24s), path for path. */
const DRAWINGS: Record<IconName, Drawing> = {
  scene: {
    grid: 24,
    width: 1.5,
    paths: [
      "M12 21C12 21 5 14.8 5 9.5C5 7.64 5.74 5.86 7.05 4.55C8.36 3.24 10.14 2.5 12 2.5C13.86 2.5 15.64 3.24 16.95 4.55C18.26 5.86 19 7.64 19 9.5C19 14.8 12 21 12 21Z",
      "M14.5 9.5C14.5 10.88 13.38 12 12 12C10.62 12 9.5 10.88 9.5 9.5C9.5 8.12 10.62 7 12 7C13.38 7 14.5 8.12 14.5 9.5Z",
    ],
  },
  search: { grid: 24, width: 1.5, paths: ["M17 11C17 14.31 14.31 17 11 17C7.69 17 5 14.31 5 11C5 7.69 7.69 5 11 5C14.31 5 17 7.69 17 11Z", "M20 20L15.5 15.5"] },
  // Not in App v8 (posting isn't in the MVP); kept for the Post screen, which Me's host entry still opens.
  post: { grid: 24, width: 1.5, paths: ["M7 3H17C19.2 3 21 4.8 21 7V17C21 19.2 19.2 21 17 21H7C4.8 21 3 19.2 3 17V7C3 4.8 4.8 3 7 3Z", "M12 7V17M7 12H17"] },
  saved: { grid: 24, width: 1.25, paths: [HEART_24] },
  savedFilled: { grid: 24, width: 1.6, solid: true, paths: [HEART_24] },
  me: { grid: 24, width: 1.5, paths: ["M15.5 8.5C15.5 10.43 13.93 12 12 12C10.07 12 8.5 10.43 8.5 8.5C8.5 6.57 10.07 5 12 5C13.93 5 15.5 6.57 15.5 8.5Z", "M5 20C6 16.5 8.8 14.5 12 14.5C15.2 14.5 18 16.5 19 20"] },
  // The tab that's open (App v8's `App / Tab bar`): the pin with its hole, and the head filled.
  sceneFilled: {
    grid: 24,
    width: 1.5,
    solid: true,
    paths: [
      "M12 21C12 21 5 14.8 5 9.5C5 7.64 5.74 5.86 7.05 4.55C8.36 3.24 10.14 2.5 12 2.5C13.86 2.5 15.64 3.24 16.95 4.55C18.26 5.86 19 7.64 19 9.5C19 14.8 12 21 12 21ZM15 9.5C15 7.84 13.66 6.5 12 6.5C10.34 6.5 9 7.84 9 9.5C9 11.16 10.34 12.5 12 12.5C13.66 12.5 15 11.16 15 9.5Z",
    ],
  },
  meFilled: { grid: 24, width: 1.5, solid: true, paths: ["M15.5 8.5C15.5 10.43 13.93 12 12 12C10.07 12 8.5 10.43 8.5 8.5C8.5 6.57 10.07 5 12 5C13.93 5 15.5 6.57 15.5 8.5Z", "M5 20C6 16.5 8.8 14.5 12 14.5C15.2 14.5 18 16.5 19 20"] },
  back: { grid: 20, width: 1.6, paths: ["M16 10H4M9 15L4 10L9 5"] },
  chevronLeft: { grid: 24, width: 1.5, paths: ["M15 5L8 12L15 19"] },
  chevronRight: { grid: 24, width: 1.5, paths: ["M9 5L16 12L9 19"] },
  // A menu row's (App v8 F1b), heavier than the list's.
  chevronRow: { grid: 24, width: 2.4, paths: ["M9 5L16 12L9 19"] },
  chevronDown: { grid: 24, width: 1.5, paths: ["M5 9L12 16L19 9"] },
  close: { grid: 24, width: 1.5, paths: ["M6 6L18 18M18 6L6 18"] },
  share: { grid: 24, width: 1.5, paths: ["M12 4V15M16 8L12 4L8 8M5 13V19H19V13"] },
  filter: {
    grid: 18,
    width: 1.2,
    paths: [
      "M2.7 4.5H9.9M13.5 4.5H15.3M2.7 9H5.4M9 9H15.3M2.7 13.5H10.8M14.4 13.5H15.3",
      "M10.8 2.7H12.6C13.1 2.7 13.5 3.1 13.5 3.6V5.4C13.5 5.9 13.1 6.3 12.6 6.3H10.8C10.3 6.3 9.9 5.9 9.9 5.4V3.6C9.9 3.1 10.3 2.7 10.8 2.7Z",
      "M6.3 7.2H8.1C8.6 7.2 9 7.6 9 8.1V9.9C9 10.4 8.6 10.8 8.1 10.8H6.3C5.8 10.8 5.4 10.4 5.4 9.9V8.1C5.4 7.6 5.8 7.2 6.3 7.2Z",
      "M11.7 11.7H13.5C14 11.7 14.4 12.1 14.4 12.6V14.4C14.4 14.9 14 15.3 13.5 15.3H11.7C11.2 15.3 10.8 14.9 10.8 14.4V12.6C10.8 12.1 11.2 11.7 11.7 11.7Z",
    ],
  },
  recent: { grid: 24, width: 1.5, paths: ["M21 12C21 16.97 16.97 21 12 21C7.03 21 3 16.97 3 12C3 7.03 7.03 3 12 3C16.97 3 21 7.03 21 12Z", "M12 7V12H16"] },
  copy: {
    grid: 20,
    width: 1.6,
    paths: [
      "M9 7H14C15.1 7 16 7.9 16 9V14C16 15.1 15.1 16 14 16H9C7.9 16 7 15.1 7 14V9C7 7.9 7.9 7 9 7Z",
      "M13 7V5C13 4.45 12.55 4 12 4H5C4.45 4 4 4.45 4 5V12C4 12.55 4.45 13 5 13H7",
    ],
  },
  map: { grid: 20, width: 1.6, paths: [MAP_20] },
  // E1 draws Directions with the map icon.
  directions: { grid: 20, width: 1.6, paths: [MAP_20] },
  external: { grid: 20, width: 1.6, paths: ["M6 14L14 6M7 6H14V13"] },
  // App v8's `icon/locate` (the map's locate-me button): an arrow pointing up and right.
  locate: { grid: 20, width: 1.6, paths: ["M17 4L4 9.3L9.6 11.4L11.7 17L17 4Z"] },
  check: { grid: 20, width: 1.6, paths: ["M4.5 10.5L8 14L15.5 6"] },
  alert: { grid: 20, width: 1.6, paths: ["M17 10C17 13.87 13.87 17 10 17C6.13 17 3 13.87 3 10C3 6.13 6.13 3 10 3C13.87 3 17 6.13 17 10Z", "M10 6.5V10.5M10 13.5V13.6"] },
  // The stepper's − and + (16 grid in the Figma, 1.6 strokes), here on 24.
  minus: { grid: 24, width: 2.4, paths: ["M5.25 12H18.75"] },
  plus: { grid: 24, width: 2.4, paths: ["M5.25 12H18.75M12 5.25V18.75"] },
  more: {
    grid: 20,
    width: 0,
    fill: true,
    paths: [
      "M5 11.3C5.72 11.3 6.3 10.72 6.3 10C6.3 9.28 5.72 8.7 5 8.7C4.28 8.7 3.7 9.28 3.7 10C3.7 10.72 4.28 11.3 5 11.3Z",
      "M10 11.3C10.72 11.3 11.3 10.72 11.3 10C11.3 9.28 10.72 8.7 10 8.7C9.28 8.7 8.7 9.28 8.7 10C8.7 10.72 9.28 11.3 10 11.3Z",
      "M15 11.3C15.72 11.3 16.3 10.72 16.3 10C16.3 9.28 15.72 8.7 15 8.7C14.28 8.7 13.7 9.28 13.7 10C13.7 10.72 14.28 11.3 15 11.3Z",
    ],
  },
  ticket: {
    grid: 20,
    width: 1.6,
    paths: [
      "M3.5 6.5C3.5 5.95 3.95 5.5 4.5 5.5H15.5C16.05 5.5 16.5 5.95 16.5 6.5V8.5C15.67 8.5 15 9.17 15 10C15 10.83 15.67 11.5 16.5 11.5V13.5C16.5 14.05 16.05 14.5 15.5 14.5H4.5C3.95 14.5 3.5 14.05 3.5 13.5V11.5C4.33 11.5 5 10.83 5 10C5 9.17 4.33 8.5 3.5 8.5V6.5Z",
    ],
  },
  wallet: { grid: 24, width: 1.5, paths: ["M5 6H19C20.1 6 21 6.9 21 8V17C21 18.1 20.1 19 19 19H5C3.9 19 3 18.1 3 17V8C3 6.9 3.9 6 5 6Z", "M3 10H21M16 14H18"] },
  calendar: { grid: 20, width: 1.6, paths: ["M5.5 4.5H14.5C15.6 4.5 16.5 5.4 16.5 6.5V14.5C16.5 15.6 15.6 16.5 14.5 16.5H5.5C4.4 16.5 3.5 15.6 3.5 14.5V6.5C3.5 5.4 4.4 4.5 5.5 4.5Z", "M3.5 8.5H16.5M7 3V6M13 3V6"] },
  beenTo: {
    grid: 20,
    width: 1.6,
    paths: [
      "M10 17.5C10 17.5 4.5 12.9 4.5 8.5C4.5 7.04 5.08 5.64 6.11 4.61C7.14 3.58 8.54 3 10 3C11.46 3 12.86 3.58 13.89 4.61C14.92 5.64 15.5 7.04 15.5 8.5C15.5 12.9 10 17.5 10 17.5Z",
      "M7.6 8.6L9.3 10.3L12.5 7",
    ],
  },
  mail: { grid: 20, width: 1.6, paths: ["M5 4.5H15C16.1 4.5 17 5.4 17 6.5V13.5C17 14.6 16.1 15.5 15 15.5H5C3.9 15.5 3 14.6 3 13.5V6.5C3 5.4 3.9 4.5 5 4.5Z", "M3.5 6L10 11L16.5 6"] },
  edit: { grid: 20, width: 1.6, paths: ["M11.5 5.5L14.5 8.5M4 16L5 12L13 4L16 7L8 15L4 16Z"] },
  host: { grid: 20, width: 1.6, paths: ["M15 7.5C15.67 8.16 16.05 9.06 16.05 10C16.05 10.94 15.67 11.84 15 12.5M6.5 11.5L7.5 15.5H9.5L8.5 12M3.5 8.5V11.5H6L12 15V5L6 8.5H3.5Z"] },
  account: { grid: 20, width: 1.6, paths: ["M13 7C13 8.66 11.66 10 10 10C8.34 10 7 8.66 7 7C7 5.34 8.34 4 10 4C11.66 4 13 5.34 13 7Z", "M4 16.5C4.8 13.5 7.2 12 10 12C12.8 12 15.2 13.5 16 16.5"] },
  privacy: { grid: 20, width: 1.6, paths: ["M6.5 9H13.5C14.6 9 15.5 9.9 15.5 11V15C15.5 16.1 14.6 17 13.5 17H6.5C5.4 17 4.5 16.1 4.5 15V11C4.5 9.9 5.4 9 6.5 9Z", "M7 9V6.5C7 4.84 8.34 3.5 10 3.5C11.66 3.5 13 4.84 13 6.5V9"] },
  bell: { grid: 20, width: 1.6, paths: ["M8.5 17H11.5M5 13.5V9C5 6.24 7.24 4 10 4C12.76 4 15 6.24 15 9V13.5L16.5 15H3.5L5 13.5Z"] },
  help: {
    grid: 20,
    width: 1.6,
    paths: [
      "M17 10C17 13.87 13.87 17 10 17C6.13 17 3 13.87 3 10C3 6.13 6.13 3 10 3C13.87 3 17 6.13 17 10Z",
      "M8 8C7.99 6.9 8.88 5.98 9.98 5.97C11.09 5.96 12 6.85 12 7.96C12 8.68 11.62 9.34 11 9.7C10.3 10.1 10 10.5 10 11.3M10 14V14.1",
    ],
  },
  logOut: { grid: 20, width: 1.6, paths: ["M8 4H5C4.45 4 4 4.45 4 5V15C4 15.55 4.45 16 5 16H8M12 13.5L15.5 10L12 6.5M15.5 10H8"] },
  // The ticket menu's (H1), on 24: a receipt, a turning-back arrow, a barred circle and a flag.
  receipt: { grid: 24, width: 1.5, paths: ["M6 3.5L8 5L10 3.5L12 5L14 3.5L16 5L18 3.5V20.5L16 19L14 20.5L12 19L10 20.5L8 19L6 20.5V3.5Z", "M9.5 9.5H14.5M9.5 13.5H14.5"] },
  refund: { grid: 24, width: 1.5, paths: ["M4.5 5V9.5H9M4.9 9.3C6.1 6.2 8.8 4.5 12 4.5C16.14 4.5 19.5 7.86 19.5 12C19.5 16.14 16.14 19.5 12 19.5C8.4 19.5 5.4 17 4.7 13.6"] },
  cancel: { grid: 24, width: 1.5, paths: ["M20 12C20 16.42 16.42 20 12 20C7.58 20 4 16.42 4 12C4 7.58 7.58 4 12 4C16.42 4 20 7.58 20 12Z", "M6.5 6.5L17.5 17.5"] },
  flag: { grid: 24, width: 1.5, paths: ["M6 20.5V4.5H17L14.5 8.5L17 12.5H6"] },
  // Event chat's (docs/design/event-chat.md §2.4), on 24: a speech box with a square tail, a barred circle, the eye
  // (struck through to hide), and a bin.
  chat: { grid: 24, width: 1.5, paths: ["M3 4H21V17H11L7 21V17H3Z"] },
  block: { grid: 24, width: 1.5, paths: ["M21 12C21 16.97 16.97 21 12 21C7.03 21 3 16.97 3 12C3 7.03 7.03 3 12 3C16.97 3 21 7.03 21 12Z", "M5.6 5.6L18.4 18.4"] },
  hide: { grid: 24, width: 1.5, paths: ["M3 12C5 8 8.3 6 12 6C15.7 6 19 8 21 12C19 16 15.7 18 12 18C8.3 18 5 16 3 12Z", "M15 12C15 13.66 13.66 15 12 15C10.34 15 9 13.66 9 12C9 10.34 10.34 9 12 9C13.66 9 15 10.34 15 12Z", "M4 4L20 20"] },
  eye: { grid: 24, width: 1.5, paths: ["M3 12C5 8 8.3 6 12 6C15.7 6 19 8 21 12C19 16 15.7 18 12 18C8.3 18 5 16 3 12Z", "M15 12C15 13.66 13.66 15 12 15C10.34 15 9 13.66 9 12C9 10.34 10.34 9 12 9C13.66 9 15 10.34 15 12Z"] },
  trash: { grid: 24, width: 1.5, paths: ["M4 6H20M9 6V3H15V6M6 6L7 21H17L18 6"] },
  // The event album's (§2.4): a frame with the sun and a hill line, and an arrow down onto a line.
  photos: {
    grid: 24,
    width: 1.5,
    paths: ["M3 5H21V19H3Z", "M18.5 9.5C18.5 10.88 17.38 12 16 12C14.62 12 13.5 10.88 13.5 9.5C13.5 8.12 14.62 7 16 7C17.38 7 18.5 8.12 18.5 9.5Z", "M3 17L9 11L14 16L16 14L21 19"],
  },
  download: { grid: 24, width: 1.5, paths: ["M12 3V15M7 10L12 15L17 10M4 20H20"] },
  offline: {
    grid: 20,
    width: 1.6,
    paths: [
      "M3 7.5C4.87 5.67 7.38 4.64 10 4.64C12.62 4.64 15.13 5.67 17 7.5M5.5 10.5C6.71 9.34 8.32 8.69 10 8.69C11.68 8.69 13.29 9.34 14.5 10.5M8 13.5C8.55 13.01 9.26 12.74 10 12.74C10.74 12.74 11.45 13.01 12 13.5M3 3L17 17",
    ],
  },
  grid: {
    grid: 20,
    width: 1.6,
    paths: [
      "M4.5 3.5H7.5C8.05 3.5 8.5 3.95 8.5 4.5V7.5C8.5 8.05 8.05 8.5 7.5 8.5H4.5C3.95 8.5 3.5 8.05 3.5 7.5V4.5C3.5 3.95 3.95 3.5 4.5 3.5Z",
      "M12.5 3.5H15.5C16.05 3.5 16.5 3.95 16.5 4.5V7.5C16.5 8.05 16.05 8.5 15.5 8.5H12.5C11.95 8.5 11.5 8.05 11.5 7.5V4.5C11.5 3.95 11.95 3.5 12.5 3.5Z",
      "M4.5 11.5H7.5C8.05 11.5 8.5 11.95 8.5 12.5V15.5C8.5 16.05 8.05 16.5 7.5 16.5H4.5C3.95 16.5 3.5 16.05 3.5 15.5V12.5C3.5 11.95 3.95 11.5 4.5 11.5Z",
      "M12.5 11.5H15.5C16.05 11.5 16.5 11.95 16.5 12.5V15.5C16.5 16.05 16.05 16.5 15.5 16.5H12.5C11.95 16.5 11.5 16.05 11.5 15.5V12.5C11.5 11.95 11.95 11.5 12.5 11.5Z",
    ],
  },
};

/**
 * Every icon the app's fan side uses, drawn as Latte's App v8 icons: rounded 1.5–1.6 strokes on a 24, 20 or 18
 * grid, scaled to `size`. A saved heart is filled. Always hidden from screen readers: the control around it carries
 * the words. No icon library, no emoji, no social-network logos.
 */
export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color: string }) {
  const drawing = DRAWINGS[name];
  // Hidden on a View around the drawing: react-native-svg hands its props to the web's <svg> as they are, where React
  // warns of an unknown `importantForAccessibility` attribute.
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox={`0 0 ${drawing.grid} ${drawing.grid}`} fill="none">
        {drawing.paths.map((d) =>
          drawing.fill ? (
            <Path key={d} d={d} fill={color} />
          ) : (
            <Path
              key={d}
              d={d}
              stroke={color}
              strokeWidth={drawing.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              fillRule="evenodd"
              // Only closed shapes fill: an open stroke (the shoulders under a filled head) stays a line.
              fill={drawing.solid && d.endsWith("Z") ? color : "none"}
            />
          ),
        )}
      </Svg>
    </View>
  );
}
