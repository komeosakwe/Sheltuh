import { useCallback } from "react";
import { Alert } from "react-native";
import { CleanupFailedError, SignOutFailedError, useAuth } from "./AuthProvider";

const CLEANUP_FAILED_DETAIL = "This phone couldn’t clear its saved data. Restart the app.";

/**
 * Asks to sign out, and says so when it didn't happen (the screen then still shows the session that's there), or
 * when it did but this phone couldn't clear its saved data.
 */
export function useSignOutPrompt(): () => void {
  const auth = useAuth();
  return useCallback(
    () =>
      Alert.alert("Sign out of Sheltüh?", "You’ll need your email and password to sign in again on this phone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => {
            auth.signOut().catch((error: unknown) => {
              // Signed out (the app is on sign-in already), but the phone kept some of its saved data.
              if (error instanceof CleanupFailedError) {
                Alert.alert("Signed out", CLEANUP_FAILED_DETAIL);
                return;
              }
              Alert.alert(
                "Still signed in",
                error instanceof SignOutFailedError ? error.message : "Couldn’t sign out. Try again.",
              );
            });
          },
        },
      ]),
    [auth],
  );
}
