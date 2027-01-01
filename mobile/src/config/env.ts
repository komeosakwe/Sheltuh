/**
 * The build's three public values (and social sign-in's optional ones), and the checks on them shared by the app at
 * run time and app.config.ts at build time (so this file uses nothing from React Native). Read with literal
 * `process.env.EXPO_PUBLIC_…` names: Expo inlines exactly those into the bundle, so they must never be secrets.
 */
export interface AppEnv {
  apiOrigin: string | undefined;
  supabaseUrl: string | undefined;
  supabasePublishableKey: string | undefined;
}

export const appEnv: AppEnv = {
  apiOrigin: process.env.EXPO_PUBLIC_API_ORIGIN?.trim(),
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL?.trim(),
  supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim(),
};

/**
 * Native Google and Apple sign-in's public values (src/auth/social-sign-in.ts). `authProviders` mirrors the web's
 * NEXT_PUBLIC_AUTH_PROVIDERS (`google`, `apple`, or `google,apple`; unset, the default, offers neither). The Google
 * values are OAuth client IDs, which are public (never the web client's secret, `GOCSPX-…`, which only Supabase
 * holds). A bad value here only hides a provider at run time; app.config.ts refuses to build with one.
 */
export interface SocialSignInEnv {
  authProviders: string | undefined;
  googleWebClientId: string | undefined;
  googleIosClientId: string | undefined;
}

export const socialSignInEnv: SocialSignInEnv = {
  authProviders: process.env.EXPO_PUBLIC_AUTH_PROVIDERS?.trim(),
  googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim(),
  googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim(),
};

/**
 * Apple Pay's merchant ID (Apple Developer → Identifiers → Merchant IDs), for the app checkout's Apple Pay
 * (src/fan/checkout/native-pay.ts). Public: it's in the app's entitlements for anyone to read. Unset (the
 * default, until the owner has made one and given Stripe its certificate) means no Apple Pay: cards still work.
 */
export const applePayEnv = {
  merchantId: process.env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID?.trim(),
};

/**
 * Stripe's publishable key (`pk_live_…` / `pk_test_…`, the web's NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY): public, made to be
 * in apps. The checkout sets Stripe up with it as it opens, so the card fields work and Google Pay can be asked about
 * before an order exists (Stripe's Android SDK needs a key for both). The server's own key, read with each order's
 * payment, always wins when they differ. Unset: Stripe is set up once the first Pay has made the order, so the card
 * fields (and Google Pay) appear then.
 */
export const stripeEnv = {
  publishableKey: process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim(),
};

/**
 * The Meta app's ID (developers.facebook.com), which Instagram needs before it opens its story composer for "Share to
 * story" (src/fan/checkout/done-share.ts). Public: it goes in the address that opens Instagram. Unset (the default): Share to
 * story opens the phone's share sheet instead.
 */
export const metaEnv = {
  appId: process.env.EXPO_PUBLIC_META_APP_ID?.trim(),
};

/**
 * Event chat (src/fan/chat), the app's side of the web's NEXT_PUBLIC_EVENT_CHAT: "1" turns it on. Anything else (unset,
 * the default) and the app never asks for an event's chat (GET /events/{id}/chat): no chat row on the event page or the
 * ticket, and a chat link opens "This chat isn't available". Read when called (a literal name, which Expo inlines at
 * build time), so tests can set it.
 */
export function eventChatEnabled(): boolean {
  return process.env.EXPO_PUBLIC_EVENT_CHAT?.trim() === "1";
}

/** What's wrong with EXPO_PUBLIC_EVENT_CHAT, in words, or null: unset, empty, "0" or "1". */
export function eventChatFlagProblem(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value === "" || value === "0" || value === "1") return null;
  return "EXPO_PUBLIC_EVENT_CHAT must be 1 (event chat on) or 0 / unset (off).";
}

/**
 * The event album (src/fan/album), the app's side of the web's NEXT_PUBLIC_EVENT_ALBUM: "1" turns it on. It lives in an
 * event's chat, so it also needs EXPO_PUBLIC_EVENT_CHAT. Anything else (unset, the default) and the app never asks for
 * an album: no Photos button in the chat, no Photos row on the event page or the ticket, and an album link opens
 * "Photos aren't available". Read when called (a literal name, which Expo inlines at build time), so tests can set it.
 */
export function eventAlbumEnabled(): boolean {
  return eventChatEnabled() && process.env.EXPO_PUBLIC_EVENT_ALBUM?.trim() === "1";
}

/** What's wrong with EXPO_PUBLIC_EVENT_ALBUM, in words, or null: unset, empty, "0" or "1". */
export function eventAlbumFlagProblem(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value === "" || value === "0" || value === "1") return null;
  return "EXPO_PUBLIC_EVENT_ALBUM must be 1 (event photos on) or 0 / unset (off).";
}

/** A Meta app ID: digits only. */
export const META_APP_ID_PATTERN = /^\d{10,20}$/;

/** The Meta app ID when it's set and well formed; null otherwise (the share sheet). */
export function metaAppId(raw: string | undefined): string | null {
  const id = raw?.trim() ?? "";
  return META_APP_ID_PATTERN.test(id) ? id : null;
}

/** What's wrong with EXPO_PUBLIC_META_APP_ID, in words, or null (unset is fine: the share sheet). */
export function metaAppIdProblem(raw: string | undefined): string | null {
  const id = raw?.trim() ?? "";
  if (id === "" || META_APP_ID_PATTERN.test(id)) return null;
  return "EXPO_PUBLIC_META_APP_ID must be a Meta app ID: digits only (Meta for Developers, App settings, Basic). Never the app secret.";
}

/** A Stripe publishable key's shape (anything else is never handed to the SDK). */
export const STRIPE_PUBLISHABLE_KEY_PATTERN = /^pk_(test|live)_[A-Za-z0-9]+$/;

/** The build's Stripe publishable key when it's set and well formed; null otherwise. */
export function stripePublishableKey(raw: string | undefined): string | null {
  const key = raw?.trim() ?? "";
  return STRIPE_PUBLISHABLE_KEY_PATTERN.test(key) ? key : null;
}

/**
 * What's wrong with EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY, in words, or null (unset is fine). A production build's must be
 * a live key: a test key there would set Stripe up in test mode under real buyers.
 */
export function stripePublishableKeyProblem(raw: string | undefined, production: boolean): string | null {
  const key = raw?.trim() ?? "";
  if (key === "") return null;
  if (!STRIPE_PUBLISHABLE_KEY_PATTERN.test(key)) return "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY must be a Stripe publishable key (pk_live_… or pk_test_…).";
  if (production && !key.startsWith("pk_live_")) return "A production build's EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY must be a live key (pk_live_…).";
  return null;
}

/** An Apple merchant ID: `merchant.` then lower-case letters, digits, dots and hyphens (`merchant.au.com.sheltuh`). */
export const APPLE_PAY_MERCHANT_ID_PATTERN = /^merchant\.[a-z0-9.-]+$/;

/** The merchant ID when it's set and well formed; null otherwise (no Apple Pay). */
export function applePayMerchantId(raw: string | undefined): string | null {
  const id = raw?.trim() ?? "";
  return APPLE_PAY_MERCHANT_ID_PATTERN.test(id) ? id : null;
}

/** What's wrong with EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID, in words, or null (unset is fine: no Apple Pay). */
export function applePayMerchantIdProblem(raw: string | undefined): string | null {
  const id = raw?.trim() ?? "";
  if (id === "" || APPLE_PAY_MERCHANT_ID_PATTERN.test(id)) return null;
  return "EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID must be an Apple merchant ID: merchant. then lower-case letters, digits, dots or hyphens (merchant.au.com.sheltuh).";
}

/**
 * The provider names EXPO_PUBLIC_AUTH_PROVIDERS may list: the web's OAUTH_PROVIDERS (lib/auth/oauth-providers.ts),
 * repeated here because app.config.ts loads this file without the app's `~/shared` path (__tests__/env.test.ts
 * keeps the two lists the same).
 */
export const AUTH_PROVIDER_NAMES = ["google", "apple"] as const;

/** A Google OAuth client ID: `<project number>-<id>.apps.googleusercontent.com`. */
export const GOOGLE_CLIENT_ID_PATTERN = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/** The URL scheme Google's iOS SDK returns to: the iOS client ID reversed (`com.googleusercontent.apps.<id>`). */
export const GOOGLE_IOS_SCHEME_PREFIX = "com.googleusercontent.apps.";

/** The iOS URL scheme for a Google iOS client ID, or null when it isn't one. */
export function googleIosUrlScheme(iosClientId: string | undefined): string | null {
  const id = iosClientId?.trim() ?? "";
  if (!GOOGLE_CLIENT_ID_PATTERN.test(id)) return null;
  return `${GOOGLE_IOS_SCHEME_PREFIX}${id.slice(0, -".apps.googleusercontent.com".length)}`;
}

/** The names EXPO_PUBLIC_AUTH_PROVIDERS lists, trimmed and lower case (unknown ones too: the build check names them). */
export function listedAuthProviders(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== "");
}

/** A Google OAuth client ID's Google Cloud project number (the part before the first "-"), or null when it isn't one. */
export function googleProjectNumber(clientId: string | undefined): string | null {
  const id = clientId?.trim() ?? "";
  return GOOGLE_CLIENT_ID_PATTERN.test(id) ? id.slice(0, id.indexOf("-")) : null;
}

/**
 * What's wrong with the social sign-in values, in words, or null when nothing is. Stricter than the run time's
 * reading (the web's parseAuthProviders, which drops unknown names): an unknown name, a listed Google without both
 * client IDs, a client ID that isn't one, and (in a production build) Google without Apple, since App Store
 * guideline 4.8 wants Sign in with Apple beside any other third-party sign-in on iOS.
 */
export function socialSignInProblem(env: SocialSignInEnv, production: boolean): string | null {
  const names = listedAuthProviders(env.authProviders);
  const unknown = names.filter((name) => !(AUTH_PROVIDER_NAMES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    return `EXPO_PUBLIC_AUTH_PROVIDERS lists ${unknown.join(", ")}: only ${AUTH_PROVIDER_NAMES.join(" and ")} are known.`;
  }
  for (const [name, value] of [
    ["EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID", env.googleWebClientId],
    ["EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID", env.googleIosClientId],
  ] as const) {
    const id = value?.trim() ?? "";
    if (id !== "" && !GOOGLE_CLIENT_ID_PATTERN.test(id)) {
      return `${name} must be a Google OAuth client ID (<number>-<id>.apps.googleusercontent.com).`;
    }
    if (id === "" && names.includes("google")) {
      return `EXPO_PUBLIC_AUTH_PROVIDERS lists google, so ${name} must be set.`;
    }
  }
  if (production && names.includes("google") && !names.includes("apple")) {
    return "A production build that offers Google must offer Apple too (App Store guideline 4.8): EXPO_PUBLIC_AUTH_PROVIDERS=google,apple.";
  }
  return null;
}

/** A development build (Expo Go, `expo start`): only there may an origin be plain http. False at build time. */
export const IS_DEV_BUILD = typeof __DEV__ !== "undefined" && __DEV__;

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/** The only kind of Supabase key the app may hold. */
export const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9_-]+$/;

/** Three dot-separated base64url parts starting `eyJ`: a JWT (the legacy anon and service_role keys are JWTs). */
const JWT_SHAPE = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

/**
 * An origin as `https://host[:port]`, or null when it isn't one: https, or with `allowHttp` (development builds
 * only) plain http to this computer or the local network. No path, query or credentials.
 */
function parseOrigin(raw: string | undefined, allowHttp: boolean): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.protocol === "https:") return url.origin;
  if (allowHttp && url.protocol === "http:" && LOCAL_HOST.test(url.hostname)) return url.origin;
  return null;
}

/** Sheltüh's API origin (see parseOrigin). */
export function parseApiOrigin(raw: string | undefined, allowHttp: boolean = IS_DEV_BUILD): string | null {
  return parseOrigin(raw, allowHttp);
}

/** The Supabase project's URL (see parseOrigin). */
export function parseSupabaseUrl(raw: string | undefined, allowHttp: boolean = IS_DEV_BUILD): string | null {
  return parseOrigin(raw, allowHttp);
}

/** What's wrong with the publishable key, in words, or null when it's one. */
export function publishableKeyProblem(raw: string | undefined): string | null {
  const key = raw?.trim() ?? "";
  if (!key) return "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY isn’t set.";
  if (JWT_SHAPE.test(key)) {
    return "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is a JWT (a legacy key, and the service_role key is one too): use the sb_publishable_ key.";
  }
  if (!PUBLISHABLE_KEY_PATTERN.test(key)) return "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be the project’s sb_publishable_ key.";
  return null;
}

/** What's missing or wrong in the build's env, in words; empty when the app can run. */
export function envProblems(env: AppEnv, allowHttp: boolean = IS_DEV_BUILD): string[] {
  const problems: string[] = [];
  if (!parseApiOrigin(env.apiOrigin, allowHttp)) problems.push("EXPO_PUBLIC_API_ORIGIN isn’t an https address.");
  if (!parseSupabaseUrl(env.supabaseUrl, allowHttp)) problems.push("EXPO_PUBLIC_SUPABASE_URL isn’t an https address.");
  const keyProblem = publishableKeyProblem(env.supabasePublishableKey);
  if (keyProblem) problems.push(keyProblem);
  return problems;
}
