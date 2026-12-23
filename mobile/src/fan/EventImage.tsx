import { Image, type ImageLoadEventData } from "expo-image";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { IMAGE_CACHE, imageFade } from "~/ui/image-cache";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { PosterArt } from "./PosterArt";

interface Props {
  event: Pick<SheltuhEvent, "imageFocus" | "poster">;
  /** The photo's absolute address (the API client's assetUrl), or none for the generated poster. */
  uri: string | undefined;
  /** Width over height (2 for the feed's 2:1); a square `size` box otherwise. */
  aspect?: number;
  /** A fixed square box in points (rows, suggestions). */
  size?: number;
  radius: number;
  /** Sold out or ended: the image (only) at 0.6; `over`, an ended event's own page (G1), at 0.5. */
  dimmed?: boolean | "over";
}

/**
 * An event's photo (docs/design/app-fan-b1.md §4.1), decorative (the words beside it carry the meaning). A
 * landscape or square photo fills the box, centred on its focus point; a portrait photo in a box that isn't
 * portrait shows whole over a blurred copy of itself; square boxes always fill. No photo, or one that fails: the
 * event's generated poster. Kept in memory and on disk (image-cache.ts), faded in only on its first load.
 */
export function EventImage({ event, uri, aspect, size, radius, dimmed = false }: Props) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = useState<string | null>(null);
  const [portrait, setPortrait] = useState(false);
  const square = size !== undefined || aspect === undefined || aspect <= 1;
  const focus = event.imageFocus;
  const position = focus ? { left: `${focus.x}%` as const, top: `${focus.y}%` as const } : ("center" as const);
  const showPhoto = uri !== undefined && failed !== uri;
  const whole = showPhoto && portrait && !square;
  const onLoad = (loaded: ImageLoadEventData) => setPortrait(loaded.source.height > loaded.source.width);
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.box,
        size !== undefined ? { width: size, height: size } : { width: "100%", aspectRatio: aspect ?? 1 },
        { borderRadius: radius, backgroundColor: palette.surface },
      ]}
    >
      <View style={[StyleSheet.absoluteFill, dimmed && styles.dimmed, dimmed === "over" && styles.over]}>
        {showPhoto ? (
          <>
            {whole ? (
              <Image source={{ uri }} style={[StyleSheet.absoluteFill, styles.backdrop]} contentFit="cover" blurRadius={24} cachePolicy={IMAGE_CACHE} />
            ) : null}
            <Image
              source={{ uri }}
              style={StyleSheet.absoluteFill}
              contentFit={whole ? "contain" : "cover"}
              contentPosition={whole ? "center" : position}
              testID="event-photo"
              transition={imageFade(reducedMotion)}
              cachePolicy={IMAGE_CACHE}
              onLoad={onLoad}
              onError={() => setFailed(uri)}
            />
          </>
        ) : (
          <PosterArt poster={event.poster} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: "hidden" },
  over: { opacity: 0.5 },
  dimmed: { opacity: 0.6 },
  backdrop: { opacity: 0.6 },
});
