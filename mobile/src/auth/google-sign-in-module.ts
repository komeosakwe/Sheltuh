/**
 * The Google Sign-In library, loaded only when asked for. Its module looks its native side up as it loads
 * (TurboModuleRegistry.getEnforcing), and Expo Go has none: a static import anywhere would crash Expo Go at launch.
 * So it's only ever reached through this dynamic import (__tests__/social-sign-in.test.ts checks no other file
 * imports it), and a failed load means no Google sign-in here. Jest mocks this file (its Babel doesn't run `import()`).
 */
export type GoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

export function loadGoogleSignInModule(): Promise<GoogleSignInModule> {
  return import("@react-native-google-signin/google-signin");
}
