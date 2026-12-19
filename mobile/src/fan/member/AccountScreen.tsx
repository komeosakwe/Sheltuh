import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { FanHeader } from "~/fan/FanHeader";
import { brand, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { useLeaveWhenSignedIn } from "./leave-account";
import { useAccountFlow } from "./MemberProvider";

/**
 * A fan account screen (sign in, create an account, confirm the email, reset the password), as App v8 A2–A6 draw
 * it: Back, the two-dot mark, the centred heading and its line, the form, and a line at the foot ("New here?"). Once an account is signed in, the account screens close and the sign-in is said
 * (useLeaveWhenSignedIn). While any is open, a save or follow the sign-in prompt was opened for waits for the
 * sign-in (useAccountFlow).
 */
export function AccountScreen({
  title,
  subtitle,
  footer,
  onBack,
  stayWhileSignedIn = false,
  signedInAnnouncement,
  children,
}: {
  title: string;
  /** The line under the heading ("Log in to see your tickets and saves." in A3). */
  subtitle?: string;
  /** The line at the foot of the screen (A2's "Already on Sheltüh?", A3's "New here?"). */
  footer?: ReactNode;
  onBack?: () => void;
  /** A signed-in account opened it on purpose (confirming its email): it doesn't close on being signed in. */
  stayWhileSignedIn?: boolean;
  /** Said once a sign-in here closes the account screens ("You’re signed in." unless given). */
  signedInAnnouncement?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  useAccountFlow();
  useLeaveWhenSignedIn(!stayWhileSignedIn, signedInAnnouncement);
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/")));
  return (
    <>
      <FanHeader onBack={back} />
      <Screen grow={Boolean(footer)}>
        <View style={styles.head}>
          {/* The brand's two-dot mark (docs/design/brand-guidelines.md): decoration, not read. */}
          <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.dot} />
            <View style={styles.dot} />
          </View>
          <AppText variant="fH2" accessibilityRole="header" style={styles.centred}>
            {title}
          </AppText>
          {subtitle ? (
            <AppText variant="fBodyS" tone="muted" style={styles.centred}>
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {children}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  // A2–A6: the mark 64 under Back, the heading 24 under it, the form 64 under the line.
  head: { alignItems: "center", rowGap: space(1), paddingTop: space(4), paddingBottom: space(6) },
  dots: { flexDirection: "row", columnGap: space(2), marginBottom: space(2) },
  dot: { width: 16, height: 16, borderRadius: 4, backgroundColor: brand.signal },
  centred: { textAlign: "center" },
  // A2, A3: the foot line at the bottom of the screen, centred.
  footer: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", columnGap: space(1), marginTop: "auto", paddingTop: space(4) },
});
