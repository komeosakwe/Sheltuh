import { useCallback } from "react";
import { Alert } from "react-native";
import { useAuth } from "~/auth/AuthProvider";
import { useOfflineDoor } from "./offline/OfflineDoorProvider";

/** The sign-out warning: plain when nothing would be lost, a warning with the number when let-ins haven't synced. */
export function signOutWarning(unsynced: number | null): { title: string; message: string; confirm: string } {
  if (unsynced === null) {
    return {
      title: "Offline let-ins may not have synced",
      message: "This phone couldn’t check. Signing out deletes any that haven’t synced, and Sheltüh never checks them.",
      confirm: "Sign out and delete",
    };
  }
  if (unsynced === 0) {
    return {
      title: "Sign out of Sheltüh?",
      message: "You’ll need your email and password to sign in again on this phone.",
      confirm: "Sign out",
    };
  }
  const them = unsynced === 1 ? "1 offline let-in hasn’t" : `${unsynced.toLocaleString("en-AU")} offline let-ins haven’t`;
  return {
    title: `${them} synced`,
    message:
      "Signing out deletes them from this phone, and Sheltüh never checks them. Stay signed in with a connection until they sync.",
    confirm: "Sign out and delete",
  };
}

/**
 * Signing out on purpose (the picker's Sign out): asks first, warning when let-ins haven't synced, then wipes this
 * phone's Offline door (rows, settings and key) and ends the session. A session that ended by itself ("Sign in
 * again" after a 401) doesn't come through here: its let-ins wait, encrypted, for the same account to sign back in,
 * and are wiped if another account does.
 */
export function useDoorSignOut(): () => Promise<void> {
  const auth = useAuth();
  const offline = useOfflineDoor();
  const door = offline?.door ?? null;
  return useCallback(async () => {
    let unsynced: number | null = 0;
    try {
      unsynced = door ? await door.unsyncedCount() : 0;
    } catch {
      // Can't tell: warn as if something might be lost.
      unsynced = null;
    }
    const warning = signOutWarning(unsynced);
    Alert.alert(warning.title, warning.message, [
      { text: "Cancel", style: "cancel" },
      {
        text: warning.confirm,
        style: "destructive",
        onPress: () => {
          void (async () => {
            let wipeFailed = false;
            try {
              await door?.wipe();
            } catch {
              wipeFailed = true;
            }
            await auth.signOut();
            if (wipeFailed) {
              Alert.alert(
                "This phone’s offline door wasn’t cleared",
                "It stays encrypted on this phone, and is deleted if another account signs in here.",
              );
            }
          })();
        },
      },
    ]);
  }, [auth, door]);
}
