import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { OFFLINE_MESSAGE } from "~/api/client";
import { useAuth } from "~/auth/AuthProvider";
import { FanHeader } from "~/fan/FanHeader";
import { FAN_SIGN_IN } from "~/fan/member/MemberProvider";
import { TabPlaceholder } from "~/fan/member/TabState";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";

/**
 * A page off Me's ⋯ menu (App v8 F2, F5, F6, F8): Back, the page's name, then its content. For the signed-in account
 * only: while the sign-in is read, can't be refreshed or has ended, it says that instead of its content.
 */
export function SettingsScreen({ title, onBack, children }: { title: string; onBack?: () => void; children: ReactNode }) {
  const router = useRouter();
  const { state, retrySession } = useAuth();
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/me")));
  return (
    <>
      <FanHeader onBack={back} />
      <Screen>
        <AppText variant="fH2" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
          {title}
        </AppText>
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
    </>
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
  title: { marginBottom: space(1) },
  section: { rowGap: space(1), marginTop: space(2) },
});
