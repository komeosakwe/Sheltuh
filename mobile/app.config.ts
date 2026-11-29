import type { ConfigContext, ExpoConfig } from "expo/config";

import { parseApiOrigin, parseSupabaseUrl, publishableKeyProblem } from "./src/config/env.ts";

/**
 * The app's config (mobile/README.md). Env per EAS profile is only the three public values:
 * EXPO_PUBLIC_API_ORIGIN, EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. They're baked into
 * the JavaScript bundle, so none of them may be a secret.
 */

/** The only API origin a production build may talk to. */
export const PRODUCTION_API_ORIGIN = "https://sheltuh.com.au";

/** Prefixes of server-only keys (Supabase secret, Stripe live/test/restricted, Stripe webhook). */
const SECRET_PREFIXES = ["sb_secret_", "sk_live", "sk_test", "rk_", "whsec_"];

const PUBLIC_NAMES = ["EXPO_PUBLIC_API_ORIGIN", "EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] as const;

/**
 * Throws when the build's public env could ship a mistake, in every profile: a server-only key in any public
 * value, or a Supabase key that isn't a publishable one (a JWT included: the service_role key is one). A
 * production build must also use the production API and https Supabase. (Plain http is for development builds
 * only, checked again at run time: src/config/env.ts.)
 */
export function assertReleaseEnv(env: Record<string, string | undefined>): void {
  for (const name of PUBLIC_NAMES) {
    const value = env[name]?.trim() ?? "";
    if (SECRET_PREFIXES.some((prefix) => value.startsWith(prefix))) {
      throw new Error(`${name} looks like a server-only secret. Only the publishable key may be in the app.`);
    }
  }
  const keyProblem = publishableKeyProblem(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (keyProblem) throw new Error(keyProblem);
  const profile = env.EAS_BUILD_PROFILE ?? env.APP_PROFILE;
  if (profile === "production") {
    if (parseApiOrigin(env.EXPO_PUBLIC_API_ORIGIN, false) !== PRODUCTION_API_ORIGIN) {
      throw new Error(`A production build must use EXPO_PUBLIC_API_ORIGIN=${PRODUCTION_API_ORIGIN}.`);
    }
    if (!parseSupabaseUrl(env.EXPO_PUBLIC_SUPABASE_URL, false)) {
      throw new Error("A production build needs EXPO_PUBLIC_SUPABASE_URL as an https address.");
    }
  }
}

export const CAMERA_PERMISSION = "Sheltüh uses the camera to scan ticket QR codes at your event’s door.";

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
    },
    android: {
      package: "au.com.sheltuh.app",
      allowBackup: false,
      // Never the microphone; and the session lives in the app's own sandbox, so no shared storage either.
      blockedPermissions: [
        "android.permission.RECORD_AUDIO",
        "android.permission.READ_EXTERNAL_STORAGE",
        "android.permission.WRITE_EXTERNAL_STORAGE",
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
