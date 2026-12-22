import { useEffect, useMemo, useState } from "react";
import { useAuth } from "./AuthProvider";
import { configuredProviders, isAppleSignInAvailable, type OAuthProvider } from "./social-sign-in";

/** Whether this device has Sign in with Apple: asked once, then kept for the app's life (it doesn't change). */
let appleAvailable: boolean | undefined;
let appleAsked: Promise<boolean> | null = null;

function askApple(): Promise<boolean> {
  appleAsked ??= isAppleSignInAvailable().then((available) => {
    appleAvailable = available;
    return available;
  });
  return appleAsked;
}

/** Forgets the device's answer: for tests only, which change the platform between renders. */
export function forgetAppleAvailability(): void {
  appleAvailable = undefined;
  appleAsked = null;
}

const NONE: readonly OAuthProvider[] = [];

/**
 * The providers this phone offers, in button order (Apple, then Google; docs/design/app-fan-b1.md §5.10a): each
 * listed in EXPO_PUBLIC_AUTH_PROVIDERS, with its config, on a platform that has it (Apple: iOS, and the device says
 * yes), never in Expo Go, and never in demo mode (auth unconfigured). Apple's answer is asked once (the sign-in
 * prompt, mounted with the fan side, asks it at start-up) and kept; until it's known, nothing is offered, never
 * Google alone first, so the buttons never reflow. Empty when nothing is offered.
 */
export function useOfferedProviders(): readonly OAuthProvider[] {
  const { state } = useAuth();
  const configured = useMemo(() => configuredProviders(), []);
  const wantsApple = configured.includes("apple");
  const [apple, setApple] = useState<boolean | undefined>(() => (wantsApple ? appleAvailable : false));

  useEffect(() => {
    if (!wantsApple || apple !== undefined) return undefined;
    let live = true;
    void askApple().then((available) => {
      if (live) setApple(available);
    });
    return () => {
      live = false;
    };
  }, [wantsApple, apple]);

  const unconfigured = state.status === "unconfigured";
  return useMemo(() => {
    if (unconfigured || configured.length === 0) return NONE;
    if (wantsApple && apple === undefined) return NONE;
    return configured.filter((provider) => provider !== "apple" || apple === true);
  }, [unconfigured, configured, wantsApple, apple]);
}
