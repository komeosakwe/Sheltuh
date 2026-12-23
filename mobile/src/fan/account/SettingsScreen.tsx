import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useAuth } from "~/auth/AuthProvider";
import { FanHeader } from "~/fan/FanHeader";
import { FAN_SIGN_IN } from "~/fan/member/MemberProvider";
import { TabPlaceholder } from "~/fan/member/TabState";
import { PaletteScope, usePalette } from "~/theme/palette";
import { figma, raisedPage, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Screen, stripBottom } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

/**
 * A page off Me's ⋯ menu (App v8 F2, F5, F6, F8): Back, the page's name, then its content. For the signed-in account
 * only: while the sign-in is read, can't be refreshed or has ended, it says that instead of its content.
 */
export function SettingsScreen({
  title,
  subtitle,
  onBack,
  raised = false,
  action,
  cover,
  children,
}: {
  title: string;
  /** The mono line under the name, over a hairline (H9). */
  subtitle?: string;
  onBack?: () => void;
  /** The page on the raised grey (H9, HO2) rather than black. */
  raised?: boolean;
  /** The page's one button, held at the bottom of the screen while the content scrolls (H9, F2). */
  action?: ReactNode;
  /** Edge to edge at the top of the scrolling content (F2's banner and photo). */
  cover?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const { state, retrySession } = useAuth();
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/me")));
  const page = (
    <>
      <FanHeader onBack={back} title={title} subtitle={subtitle} />
      <Screen top={cover ? 0 : subtitle ? space(2) : space(1)} cover={state.status === "signed-in" ? cover : undefined}>
        {state.status === "signed-in" ? (
          children
        ) : state.status === "offline" ? (
          <StateMessage
            alert
            title="Couldn’t check your sign-in"
            body={OFFLINE_MESSAGE}
            action={{ label: "Try again", onPress: () => void retrySession().catch(() => undefined) }}
          />
        ) : state.status === "loading" ? (
          <TabPlaceholder label="Loading your account" />
        ) : (
          <StateMessage title="You’re signed out" body="Sign in to see this." action={{ label: "Sign in", onPress: () => router.push(FAN_SIGN_IN) }} />
        )}
      </Screen>
      {action && state.status === "signed-in" ? action : null}
    </>
  );
  return raised ? <PaletteScope palette={raisedPage}>{page}</PaletteScope> : page;
}

/** The strip a page's one button sits in: 16 over it, 32 under it (40 with a line over it, F2). */
export function PageAction({ line = false, children }: { line?: boolean; children: ReactNode }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.action, { backgroundColor: palette.background, paddingBottom: stripBottom(insets.bottom) + (line ? space(1) : 0) }, line && styles.actionLine]}>{children}</View>
  );
}

/** A group of rows or settings under its own small heading. */
export function SettingsSection({ title, body, children }: { title: string; body?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="fH4" accessibilityRole="header">
        {title}
      </AppText>
      {body ? (
        <AppText variant="fBodyS" tone="muted">
          {body}
        </AppText>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  action: { alignItems: "center", rowGap: space(1), paddingTop: space(2), paddingHorizontal: space(2) },
  actionLine: { borderTopWidth: 1, borderTopColor: figma.line },
  section: { rowGap: space(1), marginTop: space(2) },
});
