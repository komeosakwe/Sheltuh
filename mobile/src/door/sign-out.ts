import { useCallback } from "react";
import { PLAIN_SIGN_OUT, useSignOutPrompt, type SignOutWarning } from "~/auth/useSignOutPrompt";
import { useOfflineDoor } from "./offline/OfflineDoorProvider";

/** The sign-out question: plain when nothing would be lost, a warning with the number when let-ins haven't synced. */
export function signOutWarning(unsynced: number | null): SignOutWarning {
  if (unsynced === null) {
    return {
      title: "Offline let-ins may not have synced",
      message: "This phone couldn’t check. Signing out deletes any that haven’t synced, and Sheltüh never checks them.",
      confirm: "Sign out and delete",
    };
  }
  if (unsynced === 0) return PLAIN_SIGN_OUT;
  const them = unsynced === 1 ? "1 offline let-in hasn’t" : `${unsynced.toLocaleString("en-AU")} offline let-ins haven’t`;
  return {
    title: `${them} synced`,
    message:
      "Signing out deletes them from this phone, and Sheltüh never checks them. Stay signed in with a connection until they sync.",
    confirm: "Sign out and delete",
  };
}

const WIPE_FAILED = {
  title: "This phone’s offline door wasn’t cleared",
  message: "It stays encrypted on this phone, and is deleted if another account signs in here.",
};

/**
 * Signing out on purpose (the picker's Sign out), through A1's prompt: warns first when let-ins haven't synced;
 * once the session has really ended, wipes this phone's Offline door (rows, settings and key). If sign-out fails
 * the person is still signed in and nothing is deleted. A session that ends by itself doesn't come through here:
 * its let-ins wait, encrypted, for the same account to sign back in, and are wiped if another account does.
 */
export function useDoorSignOut(): () => void {
  const door = useOfflineDoor()?.door ?? null;
  const warning = useCallback(async () => {
    if (!door) return PLAIN_SIGN_OUT;
    try {
      return signOutWarning(await door.unsyncedCount());
    } catch {
      // Can't tell: warn as if something might be lost.
      return signOutWarning(null);
    }
  }, [door]);
  const afterSignOut = useCallback(async () => {
    await door?.wipe();
  }, [door]);
  return useSignOutPrompt({ warning, afterSignOut, afterSignOutFailed: WIPE_FAILED });
}
