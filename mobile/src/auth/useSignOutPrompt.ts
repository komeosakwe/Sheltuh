import { useCallback } from "react";
import { Alert } from "react-native";
import { SignOutFailedError, useAuth } from "./AuthProvider";

/** What the sign-out question says. */
export interface SignOutWarning {
  title: string;
  message: string;
  /** The destructive button's label. */
  confirm: string;
}

export const PLAIN_SIGN_OUT: SignOutWarning = {
  title: "Sign out of Sheltüh?",
  message: "You’ll need your email and password to sign in again on this phone.",
  confirm: "Sign out",
};

export interface SignOutPromptOptions {
  /** Reads what would be lost and words the question (the door's unsynced offline let-ins). Plain without it. */
  warning?: () => Promise<SignOutWarning>;
  /**
   * After the session has really ended (never when sign-out failed and the person is still signed in): clears
   * what this phone kept for the account (the door's offline store). A failure is said, not thrown.
   */
  afterSignOut?: () => Promise<void>;
  /** Said when `afterSignOut` failed. */
  afterSignOutFailed?: { title: string; message: string };
}

/** Asks to sign out, and says so when it didn't happen (the screen then still shows the session that's there). */
export function useSignOutPrompt({ warning, afterSignOut, afterSignOutFailed }: SignOutPromptOptions = {}): () => void {
  const auth = useAuth();
  return useCallback(() => {
    const ask = (words: SignOutWarning) =>
      Alert.alert(words.title, words.message, [
        { text: "Cancel", style: "cancel" },
        {
          text: words.confirm,
          style: "destructive",
          onPress: () => {
            auth.signOut().then(
              async () => {
                if (!afterSignOut) return;
                try {
                  await afterSignOut();
                } catch {
                  if (afterSignOutFailed) Alert.alert(afterSignOutFailed.title, afterSignOutFailed.message);
                }
              },
              (error: unknown) => {
                Alert.alert("Still signed in", error instanceof SignOutFailedError ? error.message : "Couldn’t sign out. Try again.");
              },
            );
          },
        },
      ]);
    if (warning) void warning().then(ask, () => ask(PLAIN_SIGN_OUT));
    else ask(PLAIN_SIGN_OUT);
  }, [auth, warning, afterSignOut, afterSignOutFailed]);
}
