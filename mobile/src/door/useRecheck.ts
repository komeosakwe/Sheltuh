import { useCallback } from "react";
import { Alert } from "react-native";
import { useAuth } from "~/auth/AuthProvider";

const OFFLINE = { title: "Couldn’t check the sign-in", message: "Sheltüh couldn’t be reached. Check your connection, then try again." };

/**
 * "Check again" after the API's 401 (A1's recheckSession; never a sign-out from the door): if the session is
 * good, `onValid` runs (retry the scan, resume the sync); if it's over, the app goes to sign-in by itself, and
 * this phone's offline let-ins wait, encrypted, for the same account; if Supabase can't be reached, that's said.
 */
export function useRecheck(): (onValid: () => void) => void {
  const auth = useAuth();
  return useCallback(
    (onValid: () => void) => {
      auth.recheckSession().then(
        (result) => {
          if (result === "signed-in") onValid();
          else if (result === "offline") Alert.alert(OFFLINE.title, OFFLINE.message);
        },
        () => Alert.alert(OFFLINE.title, OFFLINE.message),
      );
    },
    [auth],
  );
}
