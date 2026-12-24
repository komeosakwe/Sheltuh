import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { PixelRatio, StyleSheet, View } from "react-native";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { initialsFor } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { imageFade } from "~/ui/image-cache";
import { useReducedMotion } from "~/ui/useReducedMotion";

/** Only a member's photo ever gets the account's token (as the web's fetchAvatar): any other path shows initials. */
export const isMemberPhotoPath = (path: string | undefined): path is string => path !== undefined && path.startsWith("/api/profiles/");

/**
 * A member's image from the API, ready for expo-image: its address with the account's token, or null without one
 * (none set, the token not read yet, or it didn't load: `onError`).
 */
export function useMemberImage(path: string | undefined): { source: { uri: string; headers: Record<string, string> } | null; onError: () => void } {
  const api = useApiClient();
  const { getAccessToken } = useAuth();
  const uri = isMemberPhotoPath(path) ? api?.assetUrl(path) : undefined;
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!uri) return;
    let gone = false;
    getAccessToken().then(
      (value) => {
        if (!gone) setToken(value);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [uri, getAccessToken]);
  return {
    source: uri && token && failed !== uri ? { uri, headers: { Authorization: `Bearer ${token}` } } : null,
    onError: () => setFailed(uri ?? null),
  };
}

/** A member's cover, filling the banner it's in (App v8 F1, U1). On the photo's terms, and decorative as it is. */
export function MemberCover({ large, small }: { large: string | undefined; small: string | undefined }) {
  const reducedMotion = useReducedMotion();
  // 780 wide is enough for a 390 banner at 2x.
  const { source, onError } = useMemberImage(PixelRatio.get() > 2 ? large : (small ?? large));
  if (!source) return null;
  return (
    <View testID="member-cover" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={imageFade(reducedMotion)} cachePolicy="memory" onError={onError} />
    </View>
  );
}

/**
 * A member's photo (App v8's square avatar), or their initials. Photos are never public: each is asked for with the
 * account's token, so the server checks who's asking, and is kept in memory only, never on the phone's disk (a
 * member who hides their profile or blocks this account is gone the next time the app opens). Decorative: the name is
 * always beside it, or on what it's in.
 */
export function MemberPhoto({ name, path, size }: { name: string; path: string | undefined; size: 40 | 53 | 88 }) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const { source, onError } = useMemberImage(path);
  return (
    <View
      testID="member-photo"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.box, { width: size, height: size, borderRadius: size === 88 ? 16 : radius.control, backgroundColor: palette.surface, borderColor: palette.surfaceBorder }]}
    >
      {source ? (
        <Image
          source={source}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={imageFade(reducedMotion)}
          cachePolicy="memory"
          onError={onError}
        />
      ) : (
        <AppText variant={size === 88 ? "fH2" : "fBodySStrong"} maxFontSizeMultiplier={1.2}>
          {initialsFor(name)}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 1 },
});
