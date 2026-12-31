import { useCallback } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { CONFIRM_EMAIL_TO_BUY, CONFIRM_EMAIL_TO_WAITLIST } from "./member-words";
import { useMember } from "./MemberProvider";

/** What the gate is in front of: Checkout ("… to get tickets") or Join waitlist ("… to join the waitlist"). */
export type ConfirmEmailPurpose = "buy" | "waitlist";

/**
 * The email gate (docs/design/app-fan-b4.md §5.6): `gate(purpose)` is true when the signed-in account's email is
 * confirmed (go ahead). Otherwise it says so in MemberProvider's confirm-email alert (askToConfirmEmail: Cancel and
 * "Send code", which emails a code and opens the code screen, coming back here once it's accepted; one alert at a
 * time, shared with Save's and Follow's), and is false. Signed out or offline it's true: the sign-in gate
 * (MemberProvider) comes first. Me → Tickets shows ConfirmEmailState instead (a screen, not an action).
 */
export function useConfirmEmailGate(): (purpose: ConfirmEmailPurpose) => boolean {
  const { state } = useAuth();
  const { askToConfirmEmail } = useMember();
  const unconfirmed = state.status === "signed-in" && !state.emailConfirmed;
  return useCallback(
    (purpose) => {
      if (!unconfirmed) return true;
      askToConfirmEmail(purpose === "buy" ? CONFIRM_EMAIL_TO_BUY : CONFIRM_EMAIL_TO_WAITLIST);
      return false;
    },
    [unconfirmed, askToConfirmEmail],
  );
}
