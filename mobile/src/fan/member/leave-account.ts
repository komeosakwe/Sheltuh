import { useIsFocused, useNavigation, useRouter } from "expo-router";
import { useEffect } from "react";
import { useAuth } from "~/auth/AuthProvider";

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
 * and the fan is back where they came from. Only the screen on show does it. With nothing under them (these screens
 * are never a link's target, src/fan/deep-link.ts), Scene. `enabled` false: a screen a signed-in account opens on
 * purpose (confirming its email from Saved or Post) stays, and closes itself.
 */
export function useLeaveWhenSignedIn(enabled = true): void {
  const { state } = useAuth();
  const navigation = useNavigation();
  const router = useRouter();
  const focused = useIsFocused();
  const signedIn = enabled && state.status === "signed-in";
  useEffect(() => {
    if (!signedIn || !focused) return;
    const stack = navigation.getState();
    const routes = stack ? stack.routes.slice(0, stack.index + 1) : [];
    const count = accountScreensOnTop(routes);
    if (count > 0 && count < routes.length) router.dismiss(count);
    else router.replace("/");
  }, [signedIn, focused, navigation, router]);
}
