import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { resendSignUpCodeErrorCopy } from "~/auth/auth-errors";
import { useAuth } from "~/auth/AuthProvider";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";

/**
 * "Confirm your email" (docs/design/app-fan-b1.md §6.8, §6.9: the API's 403 for an unconfirmed email). "Send code"
 * emails a new code and opens the code screen, which comes back here once it's accepted. A send that fails is said
 * above the button. `purpose` ends the line: "to see your saved events", "to apply".
 */
export function ConfirmEmailState({ purpose }: { purpose: string }) {
  const router = useRouter();
  const { state, resendSignUpCode } = useAuth();
  const email = state.status === "signed-in" ? state.email : undefined;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useAnnouncement(error);

  const send = async () => {
    if (sending || !email) return;
    setSending(true);
    setError(null);
    try {
      await resendSignUpCode(email);
      router.push({ pathname: "/account/verify-email", params: { email, confirming: "1" } });
    } catch (err) {
      setError(resendSignUpCodeErrorCopy(err).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.box}>
      <AppText variant="heading" accessibilityRole="header">
        Confirm your email
      </AppText>
      <AppText tone="muted" style={styles.body}>
        {`Confirm ${email ?? "your email"} ${purpose}.`}
      </AppText>
      {email ? (
        <View style={styles.actions}>
          {error ? (
            <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
              {error}
            </AppText>
          ) : null}
          <Button hug variant="signal" label="Send code" busy={sending} busyLabel="Sending…" onPress={() => void send()} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { paddingVertical: space(2) },
  body: { marginTop: space(1) },
  actions: { marginTop: space(3), rowGap: space(1) },
});
