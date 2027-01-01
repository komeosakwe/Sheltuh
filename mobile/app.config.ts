import type { ConfigContext, ExpoConfig } from "expo/config";

import {
  applePayMerchantId,
  applePayMerchantIdProblem,
  eventAlbumFlagProblem,
  eventChatFlagProblem,
  googleIosUrlScheme,
  googleProjectNumber,
  metaAppIdProblem,
  parseApiOrigin,
  parseSupabaseUrl,
  publishableKeyProblem,
  socialSignInProblem,
  stripePublishableKeyProblem,
} from "./src/config/env.ts";
import SECRET_PATTERN_LIST from "./scripts/secret-patterns.json";

/**
 * The app's config (mobile/README.md). Env per EAS profile is the three public values:
 * EXPO_PUBLIC_API_ORIGIN, EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY (EAS environment
 * variables), plus APP_PROFILE from eas.json; and, for native Google and Apple sign-in (off when unset),
 * EXPO_PUBLIC_AUTH_PROVIDERS, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID and EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID (with, in the
 * development environment only, GOOGLE_PRODUCTION_WEB_CLIENT_ID: see googleProjectProblem); for the checkout's
 * card fields and wallets, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY and EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID (both optional);
 * for sharing straight to an Instagram story, EXPO_PUBLIC_META_APP_ID (optional); for event chat, EXPO_PUBLIC_EVENT_CHAT
 * (optional: 1 is on), and for its photo album, EXPO_PUBLIC_EVENT_ALBUM (optional: 1 is on, with the chat's on too);
 * and, for the Android map, GOOGLE_MAPS_ANDROID_API_KEY (a production build for Android needs it: androidMapsKey).
 * Every EXPO_PUBLIC_ value is baked into the JavaScript bundle, so none may be a secret.
 */

/** The only API origin a production build may talk to. */
export const PRODUCTION_API_ORIGIN = "https://sheltuh.com.au";

/** The store app's identity: bundle id, Android package and URL scheme. */
export const APP_ID = "au.com.sheltuh.app";
/**
 * A development build's own identity. Its launcher opens whatever project a link names, so it must never share
 * the store app's keychain, session file or Offline door database.
 */
export const DEV_APP_ID = "au.com.sheltuh.app.dev";

/** The server-only key shapes, the same list scripts/scan-bundle.mjs looks for in the exported bundle. */
export const SECRET_PATTERNS = SECRET_PATTERN_LIST.map(({ name, pattern }) => ({ name, pattern: new RegExp(pattern) }));

/**
 * Stricter than the bundle scan, which has to pass library code (an anon JWT, words like "task_"): no public
 * value may hold any JWT, or an `sk_`/`rk_` key of any kind.
 */
const PUBLIC_VALUE_PATTERNS = [
  ...SECRET_PATTERNS,
  { name: "JWT (the service_role key is one)", pattern: /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/ },
  { name: "Stripe key", pattern: /(?:^|[^A-Za-z0-9])(?:sk|rk)_[A-Za-z0-9]/ },
];

/** Printable ASCII only: a hidden or look-alike character could hide a key's prefix from the patterns. */
const PRINTABLE_ASCII = /^[\x20-\x7E]*$/;

type Env = Record<string, string | undefined>;

/** A Google API key's shape. */
const GOOGLE_API_KEY = /^AIza[0-9A-Za-z_-]{35}$/;

/**
 * The Android map's Google Maps key (GOOGLE_MAPS_ANDROID_API_KEY; mobile/README.md, "The Android map's key"), or
 * null when it isn't set. Not an EXPO_PUBLIC_ value: it goes in the Android manifest only, never the JavaScript.
 * iPhones use Apple Maps, which needs no key.
 */
export function androidMapsKey(env: Env): string | null {
  return env.GOOGLE_MAPS_ANDROID_API_KEY?.trim() || null;
}

/**
 * What's wrong with the Android map's key, or null. A store build for Android without one opens on a map that can't
 * load, so a production build is refused (unless EAS says it's the iOS one). Set, it must look like a key in every
 * profile. The value is never in the message.
 */
function androidMapsKeyProblem(env: Env): string | null {
  const key = androidMapsKey(env);
  if (key) return GOOGLE_API_KEY.test(key) ? null : "GOOGLE_MAPS_ANDROID_API_KEY isn’t a Google API key (AIza… and 35 more characters).";
  if (!isProductionBuild(env) || env.EAS_BUILD_PLATFORM === "ios") return null;
  return "GOOGLE_MAPS_ANDROID_API_KEY isn’t set: the Android app’s map needs a Google Maps key (mobile/README.md, “The Android map’s key”).";
}

/** A production build: EAS's profile or eas.json's APP_PROFILE says so. */
export function isProductionBuild(env: Env): boolean {
  return env.EAS_BUILD_PROFILE === "production" || env.APP_PROFILE === "production";
}

/** A development build (expo-dev-client): EAS's profile or eas.json's APP_PROFILE says so. */
export function isDevelopmentBuild(env: Env): boolean {
  return env.EAS_BUILD_PROFILE === "development" || env.APP_PROFILE === "development";
}

/** Every EXPO_PUBLIC_ value in the env: Expo inlines any of them the code names, so each is checked. */
function publicValues(env: Env): [string, string][] {
  return Object.entries(env)
    .filter(([name]) => name.startsWith("EXPO_PUBLIC_"))
    .map(([name, value]): [string, string] => [name, value ?? ""]);
}

const originRule = (production: boolean) =>
  production
    ? "an https origin only (https://host or https://host:port)"
    : "an origin only: https://host[:port], or http to this computer or the local network";

/**
 * Throws when the build's public env could ship a mistake. In every profile: an EXPO_PUBLIC_ value with a
 * character outside printable ASCII, or anything shaped like a server-only key anywhere in one (the patterns
 * above; a best-effort check, not proof a value is safe); an API or Supabase address that isn't a bare origin; a
 * Supabase key that isn't a publishable one; social sign-in values that are wrong (src/config/env.ts
 * socialSignInProblem). A production build must also use the production API, and https only, and may offer Google
 * only beside Apple. A development build may not use production's Google project (googleProjectProblem). (Plain http
 * is for development builds only, checked again at run time: src/config/env.ts.)
 */
export function assertReleaseEnv(env: Env): void {
  const production = isProductionBuild(env);
  if (production && isDevelopmentBuild(env)) {
    throw new Error("EAS_BUILD_PROFILE and APP_PROFILE disagree: one says production, the other development.");
  }
  for (const [name, value] of publicValues(env)) {
    if (!PRINTABLE_ASCII.test(value)) {
      throw new Error(`${name} has a character that isn’t printable ASCII (a hidden space or a look-alike): retype it.`);
    }
    const secret = PUBLIC_VALUE_PATTERNS.find(({ pattern }) => pattern.test(value));
    if (secret) {
      throw new Error(`${name} holds a ${secret.name}, a server-only secret. Only the publishable key may be in the app.`);
    }
  }
  if (!parseApiOrigin(env.EXPO_PUBLIC_API_ORIGIN, !production)) {
    throw new Error(`EXPO_PUBLIC_API_ORIGIN must be ${originRule(production)}, with no user, path, query or fragment.`);
  }
  if (!parseSupabaseUrl(env.EXPO_PUBLIC_SUPABASE_URL, !production)) {
    throw new Error(`EXPO_PUBLIC_SUPABASE_URL must be ${originRule(production)}, with no user, path, query or fragment.`);
  }
  const keyProblem = publishableKeyProblem(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (keyProblem) throw new Error(keyProblem);
  const socialProblem = socialSignInProblem(socialSignInEnvOf(env), production);
  if (socialProblem) throw new Error(socialProblem);
  const projectProblem = googleProjectProblem(env);
  if (projectProblem) throw new Error(projectProblem);
  const merchantProblem = applePayMerchantIdProblem(env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID);
  if (merchantProblem) throw new Error(merchantProblem);
  const stripeKeyProblem = stripePublishableKeyProblem(env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY, production);
  if (stripeKeyProblem) throw new Error(stripeKeyProblem);
  const metaProblem = metaAppIdProblem(env.EXPO_PUBLIC_META_APP_ID);
  if (metaProblem) throw new Error(metaProblem);
  const chatFlagProblem = eventChatFlagProblem(env.EXPO_PUBLIC_EVENT_CHAT);
  if (chatFlagProblem) throw new Error(chatFlagProblem);
  const albumFlagProblem = eventAlbumFlagProblem(env.EXPO_PUBLIC_EVENT_ALBUM);
  if (albumFlagProblem) throw new Error(albumFlagProblem);
  const mapsKeyProblem = androidMapsKeyProblem(env);
  if (mapsKeyProblem) throw new Error(mapsKeyProblem);
  if (production && parseApiOrigin(env.EXPO_PUBLIC_API_ORIGIN, false) !== PRODUCTION_API_ORIGIN) {
    throw new Error(`A production build must use EXPO_PUBLIC_API_ORIGIN=${PRODUCTION_API_ORIGIN}.`);
  }
}

/**
 * A development build signs in to the test Supabase project with the test Google Cloud project's clients, so its
 * Google ID tokens are never ones production's Supabase accepts (mobile/README.md, "Continue with Apple and Google").
 * The production web client's ID isn't in the repo, so the development environment names it: with
 * GOOGLE_PRODUCTION_WEB_CLIENT_ID set (not EXPO_PUBLIC_: only this check reads it, never the bundle), a development
 * build whose Google client IDs are from that ID's project is refused. Unset, nothing is checked.
 */
function googleProjectProblem(env: Env): string | null {
  const productionId = env.GOOGLE_PRODUCTION_WEB_CLIENT_ID?.trim();
  if (!productionId) return null;
  const productionProject = googleProjectNumber(productionId);
  if (!productionProject) return "GOOGLE_PRODUCTION_WEB_CLIENT_ID must be a Google OAuth client ID (<number>-<id>.apps.googleusercontent.com).";
  if (!isDevelopmentBuild(env)) return null;
  for (const name of ["EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID", "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID"] as const) {
    if (googleProjectNumber(env[name]) === productionProject) {
      return `${name} is from production's Google project: a development build uses the test Google project's clients.`;
    }
  }
  return null;
}

function socialSignInEnvOf(env: Env) {
  return {
    authProviders: env.EXPO_PUBLIC_AUTH_PROVIDERS,
    googleWebClientId: env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    googleIosClientId: env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  };
}

/**
 * The sign-in plugins. Apple's always: it adds the Sign in with Apple entitlement (`com.apple.developer.applesignin`)
 * and has no Android side. Google's only when the iOS client ID is set: its plugin needs the iOS URL scheme (the
 * client ID reversed) and otherwise expects Firebase's files, so a build without the ID (CI, or Google not set up)
 * has no Google plugin, and the app then never offers Google (src/auth/social-sign-in.ts).
 */
export function signInPlugins(env: Env): NonNullable<ExpoConfig["plugins"]> {
  const iosUrlScheme = googleIosUrlScheme(env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID);
  return [
    "expo-apple-authentication",
    ...(iosUrlScheme ? [["@react-native-google-signin/google-signin", { iosUrlScheme }] as [string, { iosUrlScheme: string }]] : []),
  ];
}

/** Stripe's config plugin's options (node_modules/@stripe/stripe-react-native/src/plugin/withStripe.ts). */
export interface StripePluginOptions {
  merchantIdentifier?: string;
  enableGooglePay: boolean;
  disableSPM: boolean;
}

/**
 * Stripe's native module for the app checkout (src/fan/checkout/native-pay.ts): its card fields, Apple Pay and Google
 * Pay.
 * - `merchantIdentifier` only when EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID is set (and well formed: assertReleaseEnv): it
 *   adds the Apple Pay entitlement (`com.apple.developer.in-app-payments`), which a build can only be signed with once
 *   the merchant ID exists in the Apple Developer account. Unset, there's no entitlement and no Apple Pay, and builds
 *   stay green before the Apple set-up is done.
 * - `enableGooglePay`: the Android manifest's `com.google.android.gms.wallet.api.enabled` (Google Pay).
 * - `disableSPM`: Stripe's iOS SDK from CocoaPods, as every other pod here, rather than Swift Package Manager, which
 *   needs the whole app built with dynamic frameworks (expo-build-properties `useFrameworks: "dynamic"`, a change to
 *   every native module's linking). Stripe calls the CocoaPods route deprecated: moving to SPM is a planned change
 *   with its own development build, not a side effect of adding checkout.
 */
export function stripePlugin(env: Env): [string, StripePluginOptions] {
  const merchantIdentifier = applePayMerchantId(env.EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID);
  return [
    "@stripe/stripe-react-native",
    { ...(merchantIdentifier ? { merchantIdentifier } : {}), enableGooglePay: true, disableSPM: true },
  ];
}

/** The brand's colours the icon and splash use (docs/design/brand-guidelines.md). */
const BLACK = "#000000";
const CREAM = "#FFFAE7";

/**
 * The icon and splash (scripts/make-icons.mjs draws them from public/brand/sheltuh-u-upper.svg). The store app: a
 * signal-orange Ü on black. "Sheltüh Dev": a black Ü on cream with a DEV band, so it's never taken for the store app.
 */
export function brandAssets(development: boolean) {
  const dev = development ? "-dev" : "";
  const background = development ? CREAM : BLACK;
  return {
    icon: `./assets/images/icon${dev}.png`,
    adaptiveIcon: {
      foregroundImage: `./assets/images/adaptive-icon${dev}.png`,
      monochromeImage: `./assets/images/adaptive-icon-monochrome${dev}.png`,
      backgroundColor: background,
    },
    splash: { image: `./assets/images/splash${dev}.png`, imageWidth: 144, resizeMode: "contain" as const, backgroundColor: background },
  };
}

export const CAMERA_PERMISSION = "Sheltüh uses the camera to scan ticket QR codes at your event’s door.";
/**
 * The map's locate-me button (While Using only, asked on its first tap): the position stays on the phone, to centre
 * the map; it's never sent or stored.
 */
export const LOCATION_PERMISSION = "Sheltüh shows where you are on the map and finds events near you. It stays on your phone.";

/**
 * The photo library's words. The app never asks for the library: the phone's own picker hands over the one photo
 * chosen, with no permission. iOS still wants the words in a build that has the picker's code.
 */
export const PHOTOS_PERMISSION = "Sheltüh uses the photo you choose as your profile photo or cover.";

/** Data the app collects: linked to the account, for the app's own function only, never tracking. */
const collected = (type: string) => ({
  NSPrivacyCollectedDataType: type,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
});

/**
 * Apple's privacy manifest (PrivacyInfo.xcprivacy). No tracking. The required-reason APIs React Native and the
 * Expo modules use: file timestamps of the app's own files (C617.1), the app's own user defaults (CA92.1), time
 * since boot to measure elapsed time (35F9.1). Disk space isn't declared here: the app's own code never reads it, and
 * expo-file-system declares its own use in its bundled PrivacyInfo.xcprivacy. Collected: the account's email and user id (sign-in), what organisers enter at the door
 * (ticket codes, undo reasons), the profile photo and cover a member chooses, each check-in's acting account and time (other usage data), and from the app checkout
 * the buyer's name (shared with the event's host) and the orders it makes (purchase history: Me → Tickets). Card and
 * wallet details go to Stripe's own SDK and servers, never to Sheltüh: Stripe's SDK declares its own collection in its
 * bundled privacy manifest.
 */
export const PRIVACY_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp", NSPrivacyAccessedAPITypeReasons: ["C617.1"] },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["CA92.1"] },
    { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategorySystemBootTime", NSPrivacyAccessedAPITypeReasons: ["35F9.1"] },
  ],
  NSPrivacyCollectedDataTypes: [
    collected("NSPrivacyCollectedDataTypeEmailAddress"),
    collected("NSPrivacyCollectedDataTypeUserID"),
    collected("NSPrivacyCollectedDataTypeOtherUserContent"),
    collected("NSPrivacyCollectedDataTypePhotosorVideos"),
    collected("NSPrivacyCollectedDataTypeOtherUsageData"),
    collected("NSPrivacyCollectedDataTypeName"),
    collected("NSPrivacyCollectedDataTypePurchaseHistory"),
  ],
} satisfies NonNullable<NonNullable<ExpoConfig["ios"]>["privacyManifests"]>;

/** The site whose links the store app opens itself (the web serves the matching files: docs/architecture.md, "App links"). */
export const APP_LINK_HOST = "sheltuh.com.au";

/**
 * iOS universal links. Which paths open the app is the site's apple-app-site-association file
 * (lib/server/handlers/app-links.ts): event pages without `?ref=` and organisers by id; their subpaths stay on the web.
 */
export const ASSOCIATED_DOMAINS = [`applinks:${APP_LINK_HOST}`];

/**
 * Android App Links. Android can't exclude a subpath or match a query, so these are the whole scope: every
 * `/events/…` path, and `/organisers/` followed by a UUID-shaped id only. Never `pathPrefix: "/organisers/"`, which
 * would take invites (`/organisers/join`), `/organisers/apply` and `/organisers/submit` from the web. What a link
 * then opens is src/fan/deep-link.ts's allowlist.
 */
export const INTENT_FILTERS = [
  {
    action: "VIEW",
    autoVerify: true,
    data: [
      { scheme: "https", host: APP_LINK_HOST, pathPrefix: "/events/" },
      { scheme: "https", host: APP_LINK_HOST, pathPattern: "/organisers/........-....-....-....-............" },
    ],
    category: ["BROWSABLE", "DEFAULT"],
  },
] satisfies NonNullable<NonNullable<ExpoConfig["android"]>["intentFilters"]>;

/**
 * The only other app iOS lets this one ask about: Instagram's story composer (modules/instagram-stories). Android's
 * half is that module's own manifest.
 */
export const QUERIES_SCHEMES = ["instagram-stories"];

export default ({ config }: ConfigContext): ExpoConfig => {
  assertReleaseEnv(process.env);
  const development = isDevelopmentBuild(process.env);
  const id = development ? DEV_APP_ID : APP_ID;
  const brand = brandAssets(development);
  const mapsKey = androidMapsKey(process.env);
  return {
    ...config,
    name: development ? "Sheltüh Dev" : "Sheltüh",
    slug: "sheltuh",
    scheme: id,
    version: "1.0.0",
    orientation: "portrait",
    icon: brand.icon,
    userInterfaceStyle: "automatic",
    ios: {
      bundleIdentifier: id,
      supportsTablet: false,
      config: { usesNonExemptEncryption: false },
      infoPlist: { LSApplicationQueriesSchemes: QUERIES_SCHEMES },
      // The checkout's name is declared for every build, which covers Google sign-in's name too (its ID token carries it).
      privacyManifests: PRIVACY_MANIFEST,
      // Store and preview builds only: the site lists only the store id, so a development build never claims links.
      ...(development ? {} : { associatedDomains: ASSOCIATED_DOMAINS }),
    },
    android: {
      package: id,
      adaptiveIcon: brand.adaptiveIcon,
      allowBackup: false,
      // Expo's default, said here so it stays: the keyboard is reported to the app (edge to edge, the window no
      // longer shrinks for it), and each screen moves its focused field clear of it (src/ui/Screen.tsx). Never "pan",
      // which slides the whole screen, header and camera included, up under the status bar.
      softwareKeyboardLayoutMode: "resize",
      // Never the microphone; the session lives in the app's own sandbox, so no shared storage either; never
      // drawing over other apps (React Native's debug manifest asks for it); and not the Wi-Fi details (NetInfo
      // asks for them, for the network's name, which the app never reads; it checks the permission first).
      blockedPermissions: [
        "android.permission.RECORD_AUDIO",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
        "android.permission.SYSTEM_ALERT_WINDOW",
        "android.permission.ACCESS_WIFI_STATE",
        // The map's locate-me button needs the position only while the app is open.
        "android.permission.ACCESS_BACKGROUND_LOCATION",
        // No advertising ID: the app shows no ads and never reads it (a Google Play services library can add it).
        "com.google.android.gms.permission.AD_ID",
      ],
      ...(development ? {} : { intentFilters: INTENT_FILTERS }),
      // Read from the build's env, never written here. Expo leaves `android.config` out of the config the app carries.
      ...(mapsKey ? { config: { googleMaps: { apiKey: mapsKey } } } : {}),
    },
    plugins: [
      // No /_sitemap screen listing every route.
      ["expo-router", { sitemap: false }],
      "expo-font",
      // The camera is A2; the permission is declared now so the config is final. Never the microphone.
      ["expo-camera", { cameraPermission: CAMERA_PERMISSION, microphonePermission: false, recordAudioAndroid: false }],
      // The profile photo and cover, from the phone's own picker: no photo library permission is ever asked for, and
      // never the microphone. The camera's words are the door's, repeated: `false` here would take the camera away
      // from the scanner on both platforms.
      ["expo-image-picker", { photosPermission: PHOTOS_PERMISSION, cameraPermission: CAMERA_PERMISSION, microphonePermission: false }],
      // The map's locate-me button: While Using only, never in the background.
      [
        "expo-location",
        {
          locationWhenInUsePermission: LOCATION_PERMISSION,
          locationAlwaysAndWhenInUsePermission: false,
          locationAlwaysPermission: false,
          isIosBackgroundLocationEnabled: false,
          isAndroidBackgroundLocationEnabled: false,
          isAndroidForegroundServiceEnabled: false,
        },
      ],
      // No Face ID prompt, and no Android backup of the keychain-held key (allowBackup is off anyway).
      ["expo-secure-store", { faceIDPermission: false, configureAndroidBackup: false }],
      // No extra exp+sheltuh:// scheme: a development build opens projects only through its own scheme.
      ["expo-dev-client", { addGeneratedScheme: false }],
      // The launch screen, the same in light and dark mode (the store app's is black anyway).
      ["expo-splash-screen", brand.splash],
      ...signInPlugins(process.env),
      stripePlugin(process.env),
    ],
    experiments: { typedRoutes: true },
  };
};
