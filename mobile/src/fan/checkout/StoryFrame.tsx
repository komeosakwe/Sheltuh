import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { initialsFor } from "~/shared";
import { brand, type } from "~/theme/tokens";

/** The story card is drawn at 360 by 640 (the web's StoryArt); everything here is that, scaled to `width`. */
const ART_WIDTH = 360;
const TOP = 92;
const BOTTOM = 104;

/**
 * The story card as it'll look once it's posted (the web's components/share/StoryFrame.tsx): a plain story screen
 * drawn round it, with progress bars, "Your story", a message box and a heart; no app's own marks or name. Decoration
 * on this screen only: what's shared is the card alone.
 */
export function StoryFrame({ width, name, children }: { width: number; /** Whose story: initials, or the two dots. */ name: string | undefined; children: ReactNode }) {
  const k = width / ART_WIDTH;
  const height = (width * 16) / 9;
  const words = { fontSize: 16 * k, lineHeight: 20 * k, color: brand.paper };
  return (
    <View testID="story-frame" style={{ width, height }}>
      {children}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Fade id="top" width={width} height={TOP * k} from="top" />
        <Fade id="bottom" width={width} height={BOTTOM * k} from="bottom" />
        <View style={[styles.top, { paddingHorizontal: 16 * k, paddingTop: 12 * k, rowGap: 12 * k }]}>
          <View style={[styles.row, { columnGap: 4 * k }]}>
            {[1, 0.4, 0.4].map((opacity, index) => (
              <View key={index} style={{ flex: 1, height: 3 * k, borderRadius: 2 * k, backgroundColor: brand.paper, opacity }} />
            ))}
          </View>
          <View style={[styles.row, { columnGap: 10 * k }]}>
            <View style={[styles.avatar, { width: 40 * k, height: 40 * k, borderRadius: 20 * k }]}>
              {name?.trim() ? (
                <Text allowFontScaling={false} style={[type.fBodySStrong, { fontSize: 14 * k, lineHeight: 20 * k, color: brand.ink }]}>
                  {initialsFor(name)}
                </Text>
              ) : (
                <View style={{ flexDirection: "row", columnGap: 2 * k }}>
                  <View style={{ width: 8 * k, height: 8 * k, borderRadius: 2 * k, backgroundColor: brand.ink }} />
                  <View style={{ width: 8 * k, height: 8 * k, borderRadius: 2 * k, backgroundColor: brand.ink }} />
                </View>
              )}
            </View>
            <Text allowFontScaling={false} style={[type.fBodySStrong, words]}>
              Your story
            </Text>
            <Text allowFontScaling={false} style={[type.fBodyS, words, styles.now]}>
              now
            </Text>
          </View>
        </View>
        <View style={[styles.bottom, styles.row, { paddingHorizontal: 16 * k, paddingBottom: 14 * k, columnGap: 16 * k }]}>
          <View style={[styles.message, { height: 40 * k, borderRadius: 20 * k, paddingHorizontal: 20 * k }]}>
            <Text allowFontScaling={false} style={[type.fBodyS, words]}>
              Send message
            </Text>
          </View>
          <Svg width={28 * k} height={28 * k} viewBox="0 0 24 24">
            <Path
              d="M12 20.5S3.5 15.6 3.5 9.4A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.5 2.4c0 6.2-8.5 11.1-8.5 11.1Z"
              fill="none"
              stroke={brand.paper}
              strokeWidth={1.75}
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      </View>
    </View>
  );
}

/** Black at 70% fading to nothing, so the white words read on any photo. */
function Fade({ id, width, height, from }: { id: string; width: number; height: number; from: "top" | "bottom" }) {
  const gradient = `story-frame-${id}`;
  return (
    <View style={from === "top" ? styles.top : styles.bottom}>
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={gradient} x1="0" y1={from === "top" ? "0" : "1"} x2="0" y2={from === "top" ? "1" : "0"}>
            <Stop offset="0" stopColor={brand.ink} stopOpacity={0.7} />
            <Stop offset="1" stopColor={brand.ink} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill={`url(#${gradient})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: "absolute", top: 0, left: 0, right: 0 },
  bottom: { position: "absolute", bottom: 0, left: 0, right: 0 },
  row: { flexDirection: "row", alignItems: "center" },
  avatar: { alignItems: "center", justifyContent: "center", backgroundColor: brand.signal },
  now: { opacity: 0.8 },
  message: { flex: 1, justifyContent: "center", borderWidth: 1, borderColor: brand.paper },
});
