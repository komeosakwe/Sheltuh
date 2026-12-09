import { useCallback } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { PLAIN_SIGN_OUT, useSignOutPrompt, type SignOutPrompt, type SignOutWarning } from "~/auth/useSignOutPrompt";
import { deviceRecentSearches } from "~/fan/recent-searches-file";
import { deviceDoorStore } from "./offline/device";
import { useOfflineDoor } from "./offline/OfflineDoorProvider";
import type { DoorStore } from "./offline/store";

/** The phone's own data a deliberate sign-out wipes beyond the session: the Offline door and recent searches. */
async function wipeAccountData(door: Pick<DoorStore, "wipe"> | null): Promise<void> {
  await Promise.all([door?.wipe(), deviceRecentSearches().clear()]);
}

/**
 * The same wipe for a deliberate sign-out from outside the door (Me's Sign out, and the sign-out after deleting the
 * account): the phone's Offline door store and recent searches, as SignOutOptions' `alsoWipe`.
 */
export function wipeDeviceAccountData(): Promise<void> {
  return wipeAccountData(deviceDoorStore());
}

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
  if (unsynced === 1) {
    return {
      title: "1 offline let-in hasn’t synced",
      message: "Signing out deletes it from this phone, and Sheltüh never checks it. Stay signed in with a connection until it syncs.",
      confirm: "Sign out and delete",
    };
  }
  return {
    title: `${unsynced.toLocaleString("en-AU")} offline let-ins haven’t synced`,
    message: "Signing out deletes them from this phone, and Sheltüh never checks them. Stay signed in with a connection until they sync.",
    confirm: "Sign out and delete",
  };
}

/**
 * Signing out on purpose (the picker's Sign out), through A1's prompt: warns first when let-ins haven't synced,
 * and wipes this phone's Offline door (rows, settings and key) as part of sign-out's own cleanup, so only once the
 * session is really gone, with the next sign-in waiting for it; a failed wipe is said as A1's "couldn't clear its
 * saved data". Recent searches go too. A session that ends by itself (a 401 the session check confirms, or one found expired at launch)
 * doesn't wipe it: its let-ins wait, encrypted, for the same account, and are wiped if another account signs in.
 */
export function useDoorSignOut(): { signOut: () => void; ready: boolean } {
  const offline = useOfflineDoor();
  const door = offline?.door ?? null;
  // Until the account's door exists, the warning and the wipe can't see its stored let-ins: Sign out waits for it
  // (a moment, while the door's screens mount). A build with no API never makes one: plain sign-out then.
  const ready = door !== null || offline === null || offline.snapshot.status === "error";
  const warning = useCallback(async () => {
    if (!door) return PLAIN_SIGN_OUT;
    try {
      return signOutWarning(await door.unsyncedCount());
    } catch {
      // Can't tell: warn as if something might be lost.
      return signOutWarning(null);
    }
  }, [door]);
  const alsoWipe = useCallback(() => wipeAccountData(door), [door]);
  const { ask } = useSignOutPrompt({ warning, alsoWipe });
  return { signOut: ask, ready };
}

/**
 * Me's Sign out (the same account and session as the door's): the same warning when let-ins haven't synced, read
 * from the phone's Offline door store without opening the door (its rows are counted for this account only), and
 * the same wipe (the door's store and recent searches), so Me never leaves unsynced let-ins behind for the next
 * account's sign-in to delete without a word. With a stored session that can't be refreshed (offline), the account
 * isn't known, so its let-ins can't be counted: it warns as if some might be lost. `onSignedOut`: signed out and
 * cleared.
 */
export function useAccountSignOut(onSignedOut?: () => void): SignOutPrompt {
  const { state } = useAuth();
  const account = state.status === "signed-in" ? state.userId : null;
  const offline = state.status === "offline";
  const warning = useCallback(async () => {
    if (!account) return offline ? signOutWarning(null) : PLAIN_SIGN_OUT;
    try {
      return signOutWarning(await deviceDoorStore().pendingCount(account));
    } catch {
      // Can't tell: warn as if something might be lost.
      return signOutWarning(null);
    }
  }, [account, offline]);
  return useSignOutPrompt({ warning, alsoWipe: wipeDeviceAccountData, onSignedOut });
}
