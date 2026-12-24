import { useIsFocused, useNavigation, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { announceQueued } from "~/ui/announce";

/** Said once the account screens close on a sign-in. */
export const SIGNED_IN_ANNOUNCEMENT = "You’re signed in.";
/** Said instead when the sign-in was confirming the email with its code. */
export const CONFIRMED_AND_SIGNED_IN_ANNOUNCEMENT = "Email confirmed. You’re signed in.";
/** Said when a signed-in account has confirmed its email (the code screen goes back). */
export const EMAIL_CONFIRMED_ANNOUNCEMENT = "Email confirmed.";

/** The fan side's account screens (src/app/(fan)/account/): sign in, create an account, confirm the email, reset. */
const ACCOUNT_SCREEN = /^account\//;

/**
 * How many account screens are on top of the stack (`routes` up to the shown one), so signing in can close them all
 * and land where the fan came from (an event, a host, a tab).
 */
export function accountScreensOnTop(routes: readonly { name: string }[]): number {
  let count = 0;
  for (let i = routes.length - 1; i >= 0 && ACCOUNT_SCREEN.test(routes[i]?.name ?? ""); i--) count++;
  return count;
}

/**
 * On an account screen: once an account is signed in (a sign-in, or a confirmed email), every account screen closes
 * and the fan is back where they came from. Only the screen on show does it. With nothing under them but Welcome
 * (these screens are never a link's target, src/fan/deep-link.ts), Scene. `enabled` false: a screen a signed-in account opens on
 * purpose (confirming its email from Saved or Post) stays, and closes itself. A sign-in made here is then said
 * (`announcement`, "You’re signed in." by default), after anything already being said.
 */
export function useLeaveWhenSignedIn(enabled = true, announcement: string = SIGNED_IN_ANNOUNCEMENT): void {
  const { state } = useAuth();
  const navigation = useNavigation();
  const router = useRouter();
  const focused = useIsFocused();
  const signedIn = enabled && state.status === "signed-in";
  // Only a sign-in made while the screen was open is said (not an account that was signed in already).
  const sawSignedOut = useRef(false);
  useEffect(() => {
    if (state.status !== "signed-in") sawSignedOut.current = true;
  }, [state.status]);
  useEffect(() => {
    if (!signedIn || !focused) return;
    const stack = navigation.getState();
    const routes = stack ? stack.routes.slice(0, stack.index + 1) : [];
    const count = accountScreensOnTop(routes);
    // Under them only Welcome (it goes as the account comes in, src/app/(fan)/_layout.tsx): the map.
    const cameFrom = routes.slice(0, routes.length - count).filter((route) => route.name !== "welcome");
    if (count > 0 && cameFrom.length > 0) router.dismiss(count);
    else router.replace("/");
    if (sawSignedOut.current) {
      sawSignedOut.current = false;
      announceQueued(announcement);
    }
  }, [signedIn, focused, navigation, router, announcement]);
}
