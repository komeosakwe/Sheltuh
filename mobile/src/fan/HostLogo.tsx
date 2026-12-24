import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { initialsFor } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { figma } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { thumbRadius } from "~/ui/fan-look";
import { IMAGE_CACHE, imageFade } from "~/ui/image-cache";
import { useReducedMotion } from "~/ui/useReducedMotion";

/**
 * A host's logo (docs/design/app-fan-b1.md §4.2), 96 on the host page, 40 in "Hosted by" and 32 in the feed's host
 * row (16 on an event tile, a radius-4 square with no initials, App v8): a circle (the Figma) or
 * a radius-8 square (FanLook.thumbShape, in the look in scope), or their initials on `surface` when there's none (or
 * it won't load). Decorative: the host's name is always beside it.
 */
export function HostLogo({ name, uri, size }: { name: string; uri: string | undefined; size: 16 | 32 | 40 | 96 }) {
  const palette = usePalette();
  const look = useFanLook();
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = useState<string | null>(null);
  const showLogo = uri !== undefined && failed !== uri;
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="host-logo"
      style={[styles.box, { width: size, height: size, borderRadius: size === 16 ? 4 : thumbRadius(look, size), backgroundColor: size === 16 ? figma.placeholder : palette.surface }]}
    >
      {showLogo ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={imageFade(reducedMotion)}
          cachePolicy={IMAGE_CACHE}
          onError={() => setFailed(uri)}
        />
      ) : size === 16 ? null : (
        <AppText variant={size === 96 ? "heading" : size <= 32 ? "tag" : "label"} maxFontSizeMultiplier={1.2}>
          {initialsFor(name)}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: "hidden", alignItems: "center", justifyContent: "center" },
});
