import { useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Path, Polygon } from "react-native-svg";

export type DoorIconName = "check" | "cross" | "alert" | "undo";

/**
 * The door's icons (the web's DoorIcon, docs/design/check-in.md §2.4): 24-unit paths, 3-unit square strokes,
 * hidden from VoiceOver (the words say it).
 */
export function DoorIcon({ name, size, color }: { name: DoorIconName; size: number; color: string }) {
  return (
    // Hidden on a View around it: react-native-svg would hand the props to the web's <svg> (src/ui/Icon.tsx).
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {name === "check" ? <Path d="M4 12.5 9.5 18 20 6.5" stroke={color} strokeWidth={3} strokeLinecap="square" strokeLinejoin="miter" /> : null}
        {name === "cross" ? <Path d="M6 6l12 12M18 6 6 18" stroke={color} strokeWidth={3} strokeLinecap="square" strokeLinejoin="miter" /> : null}
        {name === "alert" ? (
          <>
            <Path d="M12 3 22.5 21h-21z" stroke={color} strokeWidth={2.5} strokeLinejoin="miter" />
            <Path d="M12 9.5v5" stroke={color} strokeWidth={2.5} strokeLinecap="square" />
            <Circle cx={12} cy={17.75} r={1.25} fill={color} />
          </>
        ) : null}
        {name === "undo" ? (
          <Path d="M9 15 4 10l5-5M4 10h10.5a5.5 5.5 0 0 1 0 11H11" stroke={color} strokeWidth={3} strokeLinecap="square" strokeLinejoin="miter" />
        ) : null}
      </Svg>
    </View>
  );
}

/**
 * The Not-verified frame's hard-edged caution band (not decoration): 8pt tall, stripes 8pt wide at -45°, as the
 * web's repeating gradient. Static: nothing moves.
 */
export function HazardBand({ color }: { color: string }) {
  const [width, setWidth] = useState(0);
  const stripes: string[] = [];
  for (let x = -8; x < width + 8; x += 16) stripes.push(`${x},8 ${x + 8},0 ${x + 16},0 ${x + 8},8`);
  return (
    <View style={{ height: 8 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {width > 0 ? (
        <Svg width={width} height={8}>
          {stripes.map((points) => (
            <Polygon key={points} points={points} fill={color} />
          ))}
        </Svg>
      ) : null}
    </View>
  );
}
