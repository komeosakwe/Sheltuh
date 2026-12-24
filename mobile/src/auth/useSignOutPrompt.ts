import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { CleanupFailedError, SignOutFailedError, useAuth } from "./AuthProvider";

const CLEANUP_FAILED_DETAIL = "This phone couldn’t clear its saved data. Restart the app.";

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
   * More of this phone's data to wipe with the session (the door's offline store): run by signOut's own cleanup,
   * only once the session is really gone, and waited on by the next sign-in (AuthProvider's SignOutOptions).
   */
  alsoWipe?: () => Promise<void>;
  /** Signed out, and this phone cleared (not called when the sign-out failed, or its cleanup did: those alert). */
  onSignedOut?: () => void;
}

export interface SignOutPrompt {
  /** Asks to sign out. Ignored while the question is being read or is up, or a sign-out is under way. */
  ask: () => void;
  /** Signing out (for the button's busy "Signing out…"). */
  signingOut: boolean;
}

/**
 * Asks to sign out, and says so when it didn't happen (the screen then still shows the session that's there), or
 * when it did but this phone couldn't clear its saved data. One question at a time: a second tap while one is being
 * read or is up, or while signing out, does nothing.
 */
export function useSignOutPrompt({ warning, alsoWipe, onSignedOut }: SignOutPromptOptions = {}): SignOutPrompt {
  const auth = useAuth();
  const busy = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const ask = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    const done = () => {
      busy.current = false;
    };
    const question = (words: SignOutWarning) =>
      Alert.alert(words.title, words.message, [
        { text: "Cancel", style: "cancel", onPress: done },
        {
          text: words.confirm,
          style: "destructive",
          onPress: () => {
            setSigningOut(true);
            auth
              .signOut(alsoWipe ? { alsoWipe } : undefined)
              .then(
                () => onSignedOut?.(),
                (error: unknown) => {
                  // Signed out (the app is on sign-in already), but the phone kept some of its saved data.
                  if (error instanceof CleanupFailedError) {
                    Alert.alert("Signed out", CLEANUP_FAILED_DETAIL);
                    return;
                  }
                  Alert.alert("Still signed in", error instanceof SignOutFailedError ? error.message : "Couldn’t sign out. Try again.");
                },
              )
              .finally(() => {
                done();
                setSigningOut(false);
              });
          },
        },
      ]);
    if (warning) void warning().then(question, () => question(PLAIN_SIGN_OUT));
    else question(PLAIN_SIGN_OUT);
  }, [auth, warning, alsoWipe, onSignedOut]);
  return { ask, signingOut };
}
