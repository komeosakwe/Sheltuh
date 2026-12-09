/**
 * The native sign-in modules, mocked the same way in every test file that needs them (never the libraries' global
 * mocks, so each test says how a sheet ends). Use them from a `jest.mock` factory through `jest.requireActual`:
 *
 *   jest.mock("expo-apple-authentication", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").appleAuthenticationMock());
 */
import type { AppleAuthenticationCredential } from "expo-apple-authentication";

/** An error with a native module's `code` ("ERR_REQUEST_CANCELED", Google's status codes). */
export const coded = (code: string) => Object.assign(new Error(code), { code });

/**
 * expo-apple-authentication: the device has Sign in with Apple, and Apple's sheet fails as a real request does
 * (`ERR_REQUEST_FAILED`) until a test says otherwise. The system button is a Pressable that presents itself as
 * VoiceOver meets Apple's (a button, "Continue with Apple").
 */
export function appleAuthenticationMock() {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    isAvailableAsync: jest.fn(async () => true),
    signInAsync: jest.fn(async () => {
      throw coded("ERR_REQUEST_FAILED");
    }),
    AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
    AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
    AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
    AppleAuthenticationButton: ({ onPress, ...rest }: { onPress: () => void } & Record<string, unknown>) =>
      React.createElement(Pressable, { ...rest, accessibilityRole: "button", accessibilityLabel: "Continue with Apple", onPress }),
  };
}

/** expo-crypto's nonce parts, through Node's crypto (so a test can check the hash Apple was given). */
export function expoCryptoMock() {
  const crypto = jest.requireActual<typeof import("node:crypto")>("node:crypto");
  return {
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
    getRandomBytes: (count: number) => new Uint8Array(crypto.randomBytes(count)),
    digestStringAsync: jest.fn(async (_algorithm: string, data: string) => crypto.createHash("sha256").update(data).digest("hex")),
  };
}

/** @react-native-google-signin/google-signin: Play services present, signOut fine, signIn up to each test. */
export function googleSignInMock() {
  return {
    statusCodes: { SIGN_IN_CANCELLED: "SIGN_IN_CANCELLED", IN_PROGRESS: "IN_PROGRESS", PLAY_SERVICES_NOT_AVAILABLE: "PLAY_SERVICES_NOT_AVAILABLE" },
    isErrorWithCode: (error: unknown) => typeof error === "object" && error !== null && "code" in error,
    GoogleSignin: {
      configure: jest.fn(),
      hasPlayServices: jest.fn(async () => true),
      signOut: jest.fn(async () => null),
      signIn: jest.fn(),
    },
  };
}

/** ~/auth/google-sign-in-module: Jest's Babel doesn't run `import()`, so the loader hands over the mocked module. */
export function googleLoaderMock() {
  return { loadGoogleSignInModule: jest.fn(async () => jest.requireMock("@react-native-google-signin/google-signin")) };
}

/** An ID token's shape with `payload` (the signature is never checked here: Supabase checks it). */
export const idToken = (payload: object) =>
  ["eyJhbGciOiJSUzI1NiJ9", Buffer.from(JSON.stringify(payload)).toString("base64url"), "c2lnbmF0dXJl"].join(".");

/** Apple's credential for an identity token (Apple's type allows none). */
export function appleCredential(identityToken: string | null): AppleAuthenticationCredential {
  return { user: "apple-user", state: null, fullName: null, email: null, realUserStatus: 1, identityToken, authorizationCode: "code" };
}
