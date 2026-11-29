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
 * saved data". A session that ends by itself (a 401 the session check confirms, or one found expired at launch)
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
  const alsoWipe = useCallback(async () => {
    await door?.wipe();
  }, [door]);
  const signOut = useSignOutPrompt({ warning, alsoWipe });
  return { signOut, ready };
}
