import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApiClient } from "~/api/useApiClient";
import { useNow } from "~/ui/useNow";
import { useBackTo } from "~/fan/back-to";
import { FanHeader } from "~/fan/FanHeader";
import { RefreshNotice } from "~/fan/FeedParts";
import { HostActions } from "~/fan/HostActions";
import { HostProfileView } from "~/fan/HostProfile";
import { hostShareContent, openShareSheet, SHARE_FAILED_MESSAGE } from "~/fan/share";
import { useOrganiserProfile, type HostState } from "~/fan/useOrganiserProfile";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { thumbRadius } from "~/ui/fan-look";
import { siteUrl } from "~/ui/legal";
import { StateMessage } from "~/ui/StateMessage";

/**
 * A host's page (docs/design/app-fan-b1.md §6.6, F5): their profile and events, read with no token. Follow and Share
 * sit under the bio (one Share per screen, none in the header); Share sends their public page. A host that isn't approved, or an id that isn't one, is "not available".
 */
export default function HostScreen() {
  const router = useRouter();
  const api = useApiClient();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const params = useLocalSearchParams<{ organiserId: string }>();
  const organiserId = typeof params.organiserId === "string" ? params.organiserId : "";
  const { state, reload } = useOrganiserProfile(api, organiserId);
  const nowMs = useNow();
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const [scrolled, setScrolled] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const backTo = useBackTo();

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <FanHeader onBack={back} divided={scrolled} />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space(6) }]}
        onScroll={(scroll) => setScrolled(scroll.nativeEvent.contentOffset.y > 8)}
        scrollEventThrottle={50}
        refreshControl={
          state.status === "ready" ? (
            <RefreshControl refreshing={state.refreshing} onRefresh={reload} tintColor={palette.foreground} colors={[palette.foreground]} />
          ) : undefined
        }
      >
        <View style={styles.column}>
          {state.status === "ready" ? (
            <>
              {state.refreshError ? <RefreshNotice onRetry={reload} /> : null}
              <HostProfileView
                profile={state.profile}
                assetUrl={(path) => api?.assetUrl(path)}
                now={now}
                actions={
                  <HostActions
                    organiserId={state.profile.organiserId}
                    displayName={state.profile.displayName}
                    error={shareFailed ? SHARE_FAILED_MESSAGE : null}
                    onAction={() => setShareFailed(false)}
                    onShare={() => {
                      const host = state.profile;
                      openShareSheet(hostShareContent(host, siteUrl(""))).catch(() => setShareFailed(true));
                    }}
                  />
                }
                // Opened from this event's page: back to it, rather than another copy on top.
                onEvent={(event) => {
                  if (!backTo("events/[slug]", { slug: event.slug })) router.push({ pathname: "/events/[slug]", params: { slug: event.slug } });
                }}
              />
            </>
          ) : (
            <Status state={state} onRetry={reload} onBackToScene={() => router.replace("/")} />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function Status({ state, onRetry, onBackToScene }: { state: Exclude<HostState, { status: "ready" }>; onRetry: () => void; onBackToScene: () => void }) {
  const palette = usePalette();
  const look = useFanLook();
  if (state.status === "not-found") {
    return (
      <StateMessage
        title="This host isn’t available"
        body="Their page may have been taken down, or the link is wrong."
        action={{ label: "Back to Scene", onPress: onBackToScene }}
      />
    );
  }
  if (state.status === "error") {
    return <StateMessage alert title="Couldn’t load this host" body={state.message} action={{ label: "Try again", onPress: onRetry }} />;
  }
  const bar = (height: number, width: `${number}%`) => <View style={{ height, width, borderRadius: radius.control, backgroundColor: palette.surface }} />;
  return (
    <View accessible accessibilityLabel="Loading host" accessibilityState={{ busy: true }} style={styles.placeholder}>
      <View style={{ width: 96, height: 96, borderRadius: thumbRadius(look, 96), backgroundColor: palette.surface }} />
      {bar(32, "70%")}
      {bar(14, "50%")}
      {bar(14, "90%")}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: space(2), paddingTop: space(1) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  placeholder: { rowGap: space(1.5) },
});
