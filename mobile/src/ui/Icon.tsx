import { Platform } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

export type IconName =
  | "scene"
  | "search"
  | "post"
  | "saved"
  | "savedFilled"
  | "me"
  | "back"
  | "chevronLeft"
  | "chevronRight"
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
  | "plus";

/** Each icon's drawing on the 24-unit grid (a 20-unit live area, 2 in from each edge). */
function drawing(name: IconName, color: string, os: string) {
  const line = { stroke: color, strokeWidth: 1.5, strokeLinecap: "square" as const, strokeLinejoin: "miter" as const, fill: "none" };
  switch (name) {
    case "scene":
      return (
        <>
          <Path d="M12 21s-7-6.6-7-11.5a7 7 0 0 1 14 0C19 14.4 12 21 12 21z" {...line} />
          <Circle cx={12} cy={9.5} r={2.5} {...line} />
        </>
      );
    case "search":
      return (
        <>
          <Circle cx={10.5} cy={10.5} r={7} {...line} />
          <Path d="M15.75 15.75 21 21" {...line} />
        </>
      );
    case "post":
      // The set's one rounded drawing (§9 #27): a plus in a rounded square.
      return (
        <>
          <Rect x={3} y={3} width={18} height={18} rx={4} {...line} />
          <Path d="M12 7v10M7 12h10" {...line} />
        </>
      );
    case "saved":
      // A bookmark, its bottom edge notched 5 up at the centre.
      return <Path d="M6 3h12v18l-6-5-6 5z" {...line} />;
    case "savedFilled":
      // The same bookmark, filled: saved (never orange; the shape and the announced state carry it).
      return <Path d="M6 3h12v18l-6-5-6 5z" {...line} fill={color} />;
    case "me":
      return (
        <>
          <Circle cx={12} cy={7.5} r={4} {...line} />
          <Path d="M4 21a8 8 0 0 1 16 0" {...line} />
        </>
      );
    case "back":
      return <Path d="M15.5 5 8.5 12l7 7" {...line} />;
    case "chevronLeft":
      return <Path d="M14.5 7l-5 5 5 5" {...line} />;
    case "chevronRight":
      return <Path d="M9.5 7l5 5-5 5" {...line} />;
    case "chevronDown":
      return <Path d="M7 9.5l5 5 5-5" {...line} />;
    case "close":
      return <Path d="M6 6l12 12M18 6 6 18" {...line} />;
    case "share":
      return os === "android" ? (
        <>
          <Circle cx={18} cy={5} r={1.25} fill={color} />
          <Circle cx={6} cy={12} r={1.25} fill={color} />
          <Circle cx={18} cy={19} r={1.25} fill={color} />
          <Path d="M7.5 11.2 16.5 5.8M7.5 12.8l9 5.4" {...line} />
        </>
      ) : (
        <Path d="M12 3v12M8 7l4-4 4 4M8 10H5v11h14V10h-3" {...line} />
      );
    case "filter":
      return <Path d="M4 7h16M6 12h12M8 17h8" {...line} />;
    case "recent":
      return (
        <>
          <Circle cx={12} cy={12} r={9} {...line} />
          <Path d="M12 7v5h4" {...line} />
        </>
      );
    case "copy":
      return (
        <>
          <Rect x={8} y={7} width={12} height={14} {...line} />
          <Path d="M16 7V3H4v14h4" {...line} />
        </>
      );
    case "map":
      return <Path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15" {...line} />;
    case "directions":
      return (
        <>
          <Path d="M12 3l9 9-9 9-9-9z" {...line} />
          <Path d="M9.5 15v-3.5h5M12.5 9l2.5 2.5-2.5 2.5" {...line} />
        </>
      );
    case "external":
      return <Path d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9" {...line} />;
    case "check":
      return <Path d="M5 12.5 9.5 17 19 7" {...line} />;
    case "minus":
      // The quantity stepper's −: a 12-long line, centred.
      return <Path d="M6 12h12" {...line} />;
    case "plus":
      // The stepper's +: the post icon's inner cross alone, 12 × 12, centred.
      return <Path d="M12 6v12M6 12h12" {...line} />;
    case "alert":
      return (
        <>
          <Path d="M12 3.5 21.5 20h-19z" {...line} />
          <Path d="M12 10v4" {...line} />
          <Circle cx={12} cy={17} r={1} fill={color} />
        </>
      );
  }
}

/**
 * Every icon the fan side uses (docs/design/app-fan-b1.md §5.1): hard-edged 1.5 strokes on a 24-unit grid, as the
 * door's icons. Always hidden from screen readers: the control around it carries the words. No icon library, no
 * emoji, no social-network logos.
 */
export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {drawing(name, color, Platform.OS)}
    </Svg>
  );
}
