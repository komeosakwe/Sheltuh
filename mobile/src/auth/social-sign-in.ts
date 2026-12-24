import * as AppleAuthentication from "expo-apple-authentication";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytes } from "expo-crypto";
import { Platform } from "react-native";
import { isRecord } from "~/api/json";
import { appEnv, GOOGLE_CLIENT_ID_PATTERN, IS_DEV_BUILD, parseSupabaseUrl, socialSignInEnv, type SocialSignInEnv } from "~/config/env";
import { parseAuthProviders, type OAuthProvider } from "~/shared";
import { loadGoogleSignInModule, type GoogleSignInModule } from "./google-sign-in-module";

/**
 * Native "Continue with Apple" and "Continue with Google": each provider's own SDK signs the person in and hands
 * back an ID token, which AuthProvider.signInWithProvider exchanges with Supabase (`signInWithIdToken`). Never a
 * browser hand-off. No React here.
 *
 * - Apple: iOS only (expo-apple-authentication has no Android side), the email scope only (no name: collect less),
 *   and a nonce: Apple gets its SHA-256 (hex), Supabase the raw value, and Supabase checks one against the other.
 * - Google: @react-native-google-signin/google-signin (free edition), loaded only by a dynamic import
 *   (google-sign-in-module.ts), because it looks its native module up as it loads and Expo Go doesn't have it. On iOS
 *   Google's SDK shows Google's page in the system sign-in sheet; on Android it's Google's own account picker. The
 *   free edition can't send a nonce, so Supabase's Google provider needs "Skip nonce check" on (it applies only to
 *   this ID-token sign-in; the website's redirect flow is unaffected).
 *
 * Nothing here logs: never a token, nonce or email.
 */

export type { OAuthProvider };

/** Every screen offers them in this order (as the web's BUTTON_ORDER, lib/auth/oauth.ts): Apple, then Google. */
const BUTTON_ORDER: readonly OAuthProvider[] = ["apple", "google"];

/** The provider's name, for copy. */
export const PROVIDER_NAMES: Record<OAuthProvider, string> = { apple: "Apple", google: "Google" };

/**
 * Why a provider sign-in failed before Supabase was asked (Supabase's own refusals stay AuthErrors):
 * - `unavailable`: not offered in this build, on this platform or in Expo Go, or the provider's module is missing;
 * - `play-services`: Android's Google Play services are missing or out of date;
 * - `no-token`: the provider answered without an ID token;
 * - `no-email`: the provider's account shared no email (an Apple account can), so no account is made or kept;
 * - `offline`: whether this phone is already signed in couldn't be read (a stored session Supabase couldn't refresh);
 * - `failed`: anything else the provider's SDK said.
 */
export type SocialSignInFailure = "unavailable" | "play-services" | "no-token" | "no-email" | "offline" | "failed";

export class SocialSignInError extends Error {
  readonly provider: OAuthProvider;
  readonly reason: SocialSignInFailure;
  constructor(provider: OAuthProvider, reason: SocialSignInFailure) {
    super(`${PROVIDER_NAMES[provider]} sign-in failed: ${reason}.`);
    this.name = "SocialSignInError";
    this.provider = provider;
    this.reason = reason;
  }
}

/** What the provider's sheet gave: the ID token for Supabase, and the raw nonce when there is one (Apple). */
export interface ProviderToken {
  provider: OAuthProvider;
  idToken: string;
  nonce?: string;
  /** The token's `email` claim (read, not verified: Supabase verifies the token), or undefined when it has none. */
  email: string | undefined;
  /**
   * Apple's `authorizationCode` (Apple only, when it gave one): single use, good for 5 minutes. Only the delete
   * screen sends it on (DELETE /api/me's `appleAuthorizationCode`, so the server can revoke Sheltüh's Apple
   * authorisation); a sign-in drops it.
   */
  authorizationCode?: string;
}

export type ProviderTokenResult = { type: "token"; token: ProviderToken } | { type: "cancelled" };

const CANCELLED: ProviderTokenResult = { type: "cancelled" };

/** Expo Go: its Apple tokens are for Expo Go's own bundle ID, and it has no Google module. */
export function isExpoGo(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

/** Both Google client IDs, when both are set and well formed (the build refuses anything else: app.config.ts). */
function googleClientIds(env: SocialSignInEnv): { webClientId: string; iosClientId: string } | null {
  const webClientId = env.googleWebClientId?.trim() ?? "";
  const iosClientId = env.googleIosClientId?.trim() ?? "";
  if (!GOOGLE_CLIENT_ID_PATTERN.test(webClientId) || !GOOGLE_CLIENT_ID_PATTERN.test(iosClientId)) return null;
  return { webClientId, iosClientId };
}

/**
 * Whether a provider's ID token may be sent to this Supabase address: https, or (a development build only) plain
 * http to this computer or the local network. The build's own check (src/config/env.ts envProblems) already leaves
 * auth unconfigured otherwise; this says it again where the token is sent.
 */
export function tokenOriginIsSafe(supabaseUrl: string | undefined = appEnv.supabaseUrl, allowHttp: boolean = IS_DEV_BUILD): boolean {
  return parseSupabaseUrl(supabaseUrl, allowHttp) !== null;
}

/**
 * The providers this build may offer here, in button order: listed in EXPO_PUBLIC_AUTH_PROVIDERS (read as the web
 * reads its flag), with their config, on a platform that has them (Apple: iOS only), never in Expo Go, and never when
 * the token would go to Supabase over plain http outside a development build. Apple still needs
 * `isAppleSignInAvailable()` on the device. Empty with the flag unset (the default).
 */
export function configuredProviders(
  env: SocialSignInEnv = socialSignInEnv,
  platform: string = Platform.OS,
  expoGo: boolean = isExpoGo(),
  safeOrigin: boolean = tokenOriginIsSafe(),
): OAuthProvider[] {
  if (expoGo || !safeOrigin) return [];
  const listed = parseAuthProviders(env.authProviders);
  return BUTTON_ORDER.filter((provider) => listed.includes(provider)).filter((provider) =>
    provider === "apple" ? platform === "ios" : googleClientIds(env) !== null,
  );
}

/** Whether this device can show Sign in with Apple (false on Android and on older systems). Never rejects. */
export async function isAppleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

/** An error's `code`, when it has a string one (the native modules' codes, Supabase's AuthError codes). */
export function codeOf(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** A base64url string's bytes as UTF-8 text; throws on a character outside base64url. */
function decodeBase64Url(input: string): string {
  let bits = 0;
  let value = 0;
  let encoded = "";
  for (const char of input.replace(/=+$/, "")) {
    const index = BASE64URL.indexOf(char);
    if (index === -1) throw new Error("Not base64url.");
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      encoded += `%${((value >> bits) & 0xff).toString(16).padStart(2, "0")}`;
    }
  }
  return decodeURIComponent(encoded);
}

/**
 * A JWT's payload, when it's a JSON object. Only read (no signature check: Supabase verifies the token), to refuse
 * a token before Supabase is asked about it.
 */
export function idTokenClaims(idToken: string): Record<string, unknown> | null {
  const payloadPart = idToken.split(".")[1];
  if (!payloadPart) return null;
  try {
    const payload: unknown = JSON.parse(decodeBase64Url(payloadPart));
    return isRecord(payload) ? payload : null;
  } catch {
    return null;
  }
}

/** A JWT's `email` claim, when it's a non-empty string (to refuse an emailless Apple account before Supabase makes one). */
export function emailClaimOf(idToken: string): string | undefined {
  const email = idTokenClaims(idToken)?.email;
  return typeof email === "string" && email.trim() !== "" ? email : undefined;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function appleToken(): Promise<ProviderTokenResult> {
  if (!(await isAppleSignInAvailable())) throw new SocialSignInError("apple", "unavailable");
  const nonce = toHex(getRandomBytes(32));
  // Lower-case hex, as Supabase hashes the raw nonce to compare it with the token's claim.
  const hashedNonce = await digestStringAsync(CryptoDigestAlgorithm.SHA256, nonce);
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: hashedNonce,
    });
  } catch (error) {
    if (codeOf(error) === "ERR_REQUEST_CANCELED") return CANCELLED;
    throw new SocialSignInError("apple", "failed");
  }
  const idToken = credential.identityToken;
  if (!idToken) throw new SocialSignInError("apple", "no-token");
  const authorizationCode = credential.authorizationCode ?? undefined;
  return {
    type: "token",
    token: { provider: "apple", idToken, nonce, email: emailClaimOf(idToken), ...(authorizationCode ? { authorizationCode } : {}) },
  };
}

/** The Google module, once it has loaded (a failed load is tried again next time). */
let googleModule: GoogleSignInModule | null = null;

async function loadGoogle(): Promise<GoogleSignInModule | null> {
  if (googleModule) return googleModule;
  try {
    googleModule = await loadGoogleSignInModule();
  } catch {
    // Expo Go, or a build without the module: no Google sign-in here.
    return null;
  }
  return googleModule;
}

async function googleToken(env: SocialSignInEnv): Promise<ProviderTokenResult> {
  const ids = googleClientIds(env);
  if (!ids) throw new SocialSignInError("google", "unavailable");
  const google = await loadGoogle();
  if (!google) throw new SocialSignInError("google", "unavailable");
  const { GoogleSignin, isErrorWithCode, statusCodes } = google;
  try {
    // The web client's ID makes Android's token for it (Supabase accepts it); iOS's token is for the iOS client.
    // No offline access, so Android sends no server auth code. iOS's SDK may still return one (serverAuthCode): the
    // app never reads it, and keeps no refresh token from Google; only the ID token leaves this function.
    GoogleSignin.configure({ webClientId: ids.webClientId, iosClientId: ids.iosClientId });
    if (Platform.OS === "android" && !(await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true }))) {
      throw new SocialSignInError("google", "play-services");
    }
    // Signed out of Google first, so the account chooser always shows (as the web's prompt=select_account)
    // rather than the last account being picked silently. Bounded, as after the sign-in: a hung SDK call mustn't
    // keep the chooser from opening and AuthProvider's sign-in lock held.
    await signOutWithin(() => GoogleSignin.signOut());
    const response = await GoogleSignin.signIn();
    if (response.type === "cancelled") return CANCELLED;
    const idToken = response.data.idToken;
    if (!idToken) throw new SocialSignInError("google", "no-token");
    return { type: "token", token: { provider: "google", idToken, email: emailClaimOf(idToken) } };
  } catch (error) {
    if (error instanceof SocialSignInError) throw error;
    if (isErrorWithCode(error)) {
      // A second sign-in while one is showing is ignored (AuthProvider never starts one, but the SDK can say so).
      if (error.code === statusCodes.SIGN_IN_CANCELLED || error.code === statusCodes.IN_PROGRESS) return CANCELLED;
      if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new SocialSignInError("google", "play-services");
    }
    throw new SocialSignInError("google", "failed");
  }
}

/**
 * Opens the provider's sign-in sheet and resolves to its ID token, or "cancelled" when the person closed it.
 * Rejects with a SocialSignInError. Supabase isn't called here.
 */
export async function getProviderToken(provider: OAuthProvider, env: SocialSignInEnv = socialSignInEnv): Promise<ProviderTokenResult> {
  if (!configuredProviders(env).includes(provider)) throw new SocialSignInError(provider, "unavailable");
  return provider === "apple" ? appleToken() : googleToken(env);
}

/** How long a provider sign-out may take before the app stops waiting for it (it carries on by itself). */
export const PROVIDER_SIGN_OUT_TIMEOUT_MS = 3000;

/**
 * After a sign-in (whatever its outcome): signs out of the provider's SDK, so the app keeps no Google session of its
 * own (Supabase's session is the app's). Apple keeps none. Never rejects, and never waits longer than
 * PROVIDER_SIGN_OUT_TIMEOUT_MS: a hung SDK call mustn't hold up the next sign-in (AuthProvider waits for this).
 */
export async function endProviderSession(provider: OAuthProvider): Promise<void> {
  if (provider !== "google" || !googleModule) return;
  const { GoogleSignin } = googleModule;
  await signOutWithin(() => GoogleSignin.signOut());
}

/** Runs an SDK sign-out, waiting at most PROVIDER_SIGN_OUT_TIMEOUT_MS. Never rejects (a failed sign-out is ignored). */
async function signOutWithin(signOut: () => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PROVIDER_SIGN_OUT_TIMEOUT_MS);
  });
  try {
    const signedOut = Promise.resolve()
      .then(signOut)
      .then(
        () => undefined,
        () => undefined,
      );
    await Promise.race([signedOut, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
