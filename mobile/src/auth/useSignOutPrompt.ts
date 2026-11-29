import { useCallback } from "react";
import { Alert } from "react-native";
import { SignOutFailedError, useAuth } from "./AuthProvider";

/** Asks to sign out, and says so when it didn't happen (the screen then still shows the session that's there). */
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
