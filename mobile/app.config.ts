import type { ConfigContext, ExpoConfig } from "expo/config";

import { JWT_SHAPE, parseApiOrigin, parseSupabaseUrl, publishableKeyProblem } from "./src/config/env.ts";

/**
 * The app's config (mobile/README.md). Env per EAS profile is only the three public values:
 * EXPO_PUBLIC_API_ORIGIN, EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY (EAS environment
 * variables), plus APP_PROFILE from eas.json. Every EXPO_PUBLIC_ value is baked into the JavaScript bundle, so
 * none may be a secret.
 */

/** The only API origin a production build may talk to. */
export const PRODUCTION_API_ORIGIN = "https://sheltuh.com.au";

/** Prefixes of server-only keys (Supabase secret, Stripe secret/restricted, Stripe webhook). */
const SECRET_PREFIXES = ["sb_secret_", "sk_", "rk_", "whsec_"];

/** Every EXPO_PUBLIC_ value in the env: Expo inlines any of them the code names, so each is checked. */
function publicValues(env: Record<string, string | undefined>): [string, string][] {
  return Object.entries(env)
    .filter(([name]) => name.startsWith("EXPO_PUBLIC_"))
    .map(([name, value]): [string, string] => [name, value?.trim() ?? ""]);
}

/**
 * Throws when the build's public env could ship a mistake, in every profile: a server-only key or a JWT (the
 * service_role key is one) in any EXPO_PUBLIC_ value, or a Supabase key that isn't a publishable one. A
 * production build (EAS_BUILD_PROFILE or APP_PROFILE is "production") must also use the production API and
 * https Supabase. (Plain http is for development builds only, checked again at run time: src/config/env.ts.)
 */
export function assertReleaseEnv(env: Record<string, string | undefined>): void {
  for (const [name, value] of publicValues(env)) {
    if (SECRET_PREFIXES.some((prefix) => value.startsWith(prefix))) {
      throw new Error(`${name} looks like a server-only secret. Only the publishable key may be in the app.`);
    }
    if (JWT_SHAPE.test(value)) {
      throw new Error(
        `${name} is a JWT, which may be a server-only secret (the service_role key is one). Only the publishable key may be in the app.`,
      );
    }
  }
  const keyProblem = publishableKeyProblem(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (keyProblem) throw new Error(keyProblem);
  if (env.EAS_BUILD_PROFILE === "production" || env.APP_PROFILE === "production") {
    if (parseApiOrigin(env.EXPO_PUBLIC_API_ORIGIN, false) !== PRODUCTION_API_ORIGIN) {
      throw new Error(`A production build must use EXPO_PUBLIC_API_ORIGIN=${PRODUCTION_API_ORIGIN}.`);
    }
    if (!parseSupabaseUrl(env.EXPO_PUBLIC_SUPABASE_URL, false)) {
      throw new Error("A production build needs EXPO_PUBLIC_SUPABASE_URL as an https address.");
    }
  }
}

export const CAMERA_PERMISSION = "Sheltüh uses the camera to scan ticket QR codes at your event’s door.";

/** Data the app collects: linked to the account, for the app's own function only, never tracking. */
const collected = (type: string) => ({
  NSPrivacyCollectedDataType: type,
  NSPrivacyCollectedDataTypeLinked: true,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ["NSPrivacyCollectedDataTypePurposeAppFunctionality"],
});

/**
 * Apple's privacy manifest (PrivacyInfo.xcprivacy). No tracking. The required-reason APIs React Native and the
 * Expo modules use: file timestamps of the app's own files (C617.1), the app's own user defaults (CA92.1), and
 * time since boot to measure elapsed time (35F9.1). Collected: the account's email and user id (sign-in), and
 * what organisers enter at the door (ticket codes, undo reasons).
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
  ],
} satisfies NonNullable<NonNullable<ExpoConfig["ios"]>["privacyManifests"]>;

export default ({ config }: ConfigContext): ExpoConfig => {
  assertReleaseEnv(process.env);
  return {
    ...config,
    name: "Sheltüh",
    slug: "sheltuh",
    scheme: "au.com.sheltuh.app",
    version: "0.1.0",
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    ios: {
      bundleIdentifier: "au.com.sheltuh.app",
      supportsTablet: false,
      config: { usesNonExemptEncryption: false },
      privacyManifests: PRIVACY_MANIFEST,
    },
    android: {
      package: "au.com.sheltuh.app",
      allowBackup: false,
      // Never the microphone; the session lives in the app's own sandbox, so no shared storage either; and never
      // drawing over other apps (React Native's debug manifest asks for it).
      blockedPermissions: [
        "android.permission.RECORD_AUDIO",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
        "android.permission.SYSTEM_ALERT_WINDOW",
      ],
    },
    plugins: [
      // No /_sitemap screen listing every route.
      ["expo-router", { sitemap: false }],
      "expo-font",
      // The camera is A2; the permission is declared now so the config is final. Never the microphone.
      ["expo-camera", { cameraPermission: CAMERA_PERMISSION, microphonePermission: false, recordAudioAndroid: false }],
      // No Face ID prompt, and no Android backup of the keychain-held key (allowBackup is off anyway).
      ["expo-secure-store", { faceIDPermission: false, configureAndroidBackup: false }],
    ],
    experiments: { typedRoutes: true },
  };
};
