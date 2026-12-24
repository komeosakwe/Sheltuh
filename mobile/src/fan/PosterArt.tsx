import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Ellipse, Line, Path, Rect } from "react-native-svg";
import type { EventPoster } from "~/shared";

/** As the web's EventArt: trig rounded to 2 decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The web's renderPattern (components/EventArt.tsx), in react-native-svg: the same eight patterns and colours. */
function pattern(poster: EventPoster): ReactNode {
  const { primary, secondary } = poster;
  switch (poster.pattern) {
    case "burst":
      return (
        <>
          {Array.from({ length: 12 }, (_, i) => {
            const angle = (i / 12) * 2 * Math.PI;
            const outer = i % 2 === 0 ? 75 : 55;
            return (
              <Line
                key={i}
                x1={round2(50 + Math.cos(angle) * 15)}
                y1={round2(50 + Math.sin(angle) * 15)}
                x2={round2(50 + Math.cos(angle) * outer)}
                y2={round2(50 + Math.sin(angle) * outer)}
                stroke={i % 2 === 0 ? primary : secondary}
                strokeWidth={i % 2 === 0 ? 3 : 1.5}
                opacity={0.85}
              />
            );
          })}
          <Circle cx={50} cy={50} r={13} fill={secondary} />
          <Circle cx={50} cy={50} r={13} fill="none" stroke={primary} strokeWidth={2} />
        </>
      );
    case "rings":
      return (
        <>
          {[45, 34, 23].map((r, i) => (
            <Circle key={r} cx={50} cy={50} r={r} fill="none" stroke={i % 2 === 0 ? primary : secondary} strokeWidth={5} opacity={0.9} />
          ))}
          <Circle cx={50} cy={50} r={8} fill={secondary} />
        </>
      );
    case "grid":
      return (
        <>
          {Array.from({ length: 6 }, (_, i) => (i + 1) * (100 / 7)).map((x) => (
            <Line key={`v${x}`} x1={x} y1={0} x2={x} y2={100} stroke={primary} strokeWidth={0.6} opacity={0.45} />
          ))}
          {Array.from({ length: 4 }, (_, i) => (i + 1) * (100 / 5)).map((y) => (
            <Line key={`h${y}`} x1={0} y1={y} x2={100} y2={y} stroke={primary} strokeWidth={0.6} opacity={0.45} />
          ))}
          <Circle cx={50} cy={24} r={10} fill={secondary} opacity={0.9} />
          <Ellipse cx={50} cy={62} rx={20} ry={28} fill={secondary} opacity={0.9} />
        </>
      );
    case "stripes":
      return (
        <>
          {Array.from({ length: 6 }, (_, i) => (
            <Line key={i} x1={-20 + i * 24} y1={120} x2={40 + i * 24} y2={-20} stroke={i % 2 === 0 ? primary : secondary} strokeWidth={9} opacity={0.75} />
          ))}
        </>
      );
    case "waves":
      return (
        <>
          <Path d="M0,42 Q25,15 50,42 T100,42" stroke={primary} strokeWidth={2.5} fill="none" opacity={0.55} />
          <Path d="M0,58 Q25,30 50,58 T100,58" stroke={secondary} strokeWidth={3.5} fill="none" opacity={0.9} />
          <Path d="M0,74 Q25,50 50,74 T100,74" stroke={primary} strokeWidth={3} fill="none" opacity={0.75} />
        </>
      );
    case "confetti":
      return (
        <>
          {(
            [
              [14, 18, 5, secondary],
              [34, 12, 3, primary],
              [62, 16, 6, primary],
              [82, 24, 4, secondary],
              [20, 48, 4, primary],
              [48, 42, 7, secondary],
              [74, 52, 3.5, primary],
              [12, 78, 6, secondary],
              [40, 80, 3, primary],
              [66, 76, 5, secondary],
              [88, 70, 4, primary],
            ] as const
          ).map(([x, y, r, c], i) => (
            <Circle key={i} cx={x} cy={y} r={r} fill={c} opacity={0.9} />
          ))}
        </>
      );
    case "curtain":
      return (
        <>
          {Array.from({ length: 8 }, (_, i) => (
            <Rect key={i} x={i * 12.5} y={0} width={12.5} height={100} fill={i % 2 === 0 ? primary : secondary} opacity={0.55 + (i % 3) * 0.15} />
          ))}
        </>
      );
    case "halftone": {
      const dots: ReactNode[] = [];
      for (let row = 0; row < 6; row += 1) {
        for (let col = 0; col < 6; col += 1) {
          const cx = col * 16 + 10;
          const cy = row * 16 + 10;
          const r = round2(Math.max(1.2, 7 - Math.hypot(cx - 50, cy - 50) / 10));
          dots.push(<Circle key={`${row}-${col}`} cx={cx} cy={cy} r={r} fill={col % 2 === 0 ? primary : secondary} opacity={0.85} />);
        }
      }
      return <>{dots}</>;
    }
    default:
      return null;
  }
}

/**
 * An event's generated poster, for an event without a photo or one that didn't load (docs/design/app-fan-b1.md
 * §4.1): the web's own artwork and colourways, cropped to fill the box, no text. Decorative.
 */
export function PosterArt({ poster }: { poster: EventPoster }) {
  return (
    // Hidden on a View around it: react-native-svg would hand the props to the web's <svg> (src/ui/Icon.tsx).
    <View style={styles.fill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
        <Rect x={0} y={0} width={100} height={100} fill={poster.background} />
        {pattern(poster)}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { width: "100%", height: "100%" },
});
