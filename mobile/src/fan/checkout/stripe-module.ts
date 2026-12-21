/**
 * Stripe's React Native SDK (the app checkout's card fields, Apple Pay and Google Pay: native-pay.ts), loaded only when a
 * checkout needs it. Its module looks its native side up as it loads (TurboModuleRegistry.getEnforcing), and a build
 * without it (an Expo Go that doesn't carry it, the web export) has none: a static import anywhere would crash those at launch. So the SDK is only ever
 * reached through this dynamic import (__tests__/stripe-module.test.ts checks no other file names the package, types
 * included: the types other files need come through here), and a failed load means no card payments here: the
 * checkout says "Card payments aren't available" instead. Jest mocks this file (its Babel doesn't run `import()`).
 */
export type StripeModule = typeof import("@stripe/stripe-react-native");
export type { CardFieldInput, InitStripeParams, PlatformPay, StripeError } from "@stripe/stripe-react-native";

let loading: Promise<StripeModule | null> | null = null;

/** The SDK, or null when this build can't load it. Loaded once per run of the app; a failure is tried again next time. */
export function loadStripeModule(): Promise<StripeModule | null> {
  loading ??= import("@stripe/stripe-react-native").then(
    (module) => module,
    () => {
      loading = null;
      return null;
    },
  );
  return loading;
}
