import { useRouter } from "expo-router";
import { useCallback } from "react";
import { Alert } from "react-native";
import { resendSignUpCodeErrorCopy } from "~/auth/auth-errors";
import { useAuth } from "~/auth/AuthProvider";
import { CONFIRM_EMAIL_MESSAGE, CONFIRM_EMAIL_TO_BUY, CONFIRM_EMAIL_TO_WAITLIST } from "./member-words";

/** What the gate is in front of: Checkout ("… to get tickets") or Join waitlist ("… to join the waitlist"). */
export type ConfirmEmailPurpose = "buy" | "waitlist";

/**
 * The email gate (docs/design/app-fan-b4.md §5.6): `gate(purpose)` is true when the signed-in account's email is
 * confirmed (go ahead). Otherwise it says so in the app's alert, with Cancel and "Send code" (emails a code and opens
 * the code screen, which comes back here once it's accepted), and is false. Signed out or offline it's true: the
 * sign-in gate (MemberProvider) comes first. Me → Tickets shows ConfirmEmailState instead (a screen, not an action).
 */
export function useConfirmEmailGate(): (purpose: ConfirmEmailPurpose) => boolean {
  const router = useRouter();
  const { state, resendSignUpCode } = useAuth();
  const unconfirmedEmail = state.status === "signed-in" && !state.emailConfirmed ? (state.email ?? "") : null;
  return useCallback(
    (purpose) => {
      if (unconfirmedEmail === null) return true;
      const send = async () => {
        try {
          await resendSignUpCode(unconfirmedEmail);
          router.push({ pathname: "/account/verify-email", params: { email: unconfirmedEmail, confirming: "1" } });
        } catch (error) {
          Alert.alert("Couldn’t send the code", resendSignUpCodeErrorCopy(error).message);
        }
      };
      Alert.alert(purpose === "buy" ? CONFIRM_EMAIL_TO_BUY : CONFIRM_EMAIL_TO_WAITLIST, CONFIRM_EMAIL_MESSAGE, [
        { text: "Cancel", style: "cancel" },
        ...(unconfirmedEmail ? [{ text: "Send code", onPress: () => void send() }] : []),
      ]);
      return false;
    },
    [unconfirmedEmail, resendSignUpCode, router],
  );
}
