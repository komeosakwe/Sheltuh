import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * The app's config (docs: the native app plan, §2.5). Env per EAS profile is only the three public values:
 * EXPO_PUBLIC_API_ORIGIN, EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. They're baked into
 * the JavaScript bundle, so none of them may be a secret.
 */

/** The only API origin a production build may talk to. */
export const PRODUCTION_API_ORIGIN = "https://sheltuh.com.au";

/** Prefixes of server-only keys (Supabase secret, Stripe live/test/restricted, Stripe webhook). */
const SECRET_PREFIXES = ["sb_secret_", "sk_live", "sk_test", "rk_", "whsec_"];

/** Throws when the build's public env could ship a mistake: a secret key, or a production build off production. */
export function assertReleaseEnv(env: Record<string, string | undefined>): void {
  for (const name of ["EXPO_PUBLIC_API_ORIGIN", "EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]) {
    const value = env[name] ?? "";
    if (SECRET_PREFIXES.some((prefix) => value.startsWith(prefix))) {
      throw new Error(`${name} looks like a server-only secret. Only the publishable key may be in the app.`);
    }
  }
  const profile = env.EAS_BUILD_PROFILE ?? env.APP_PROFILE;
  if (profile === "production") {
    if (env.EXPO_PUBLIC_API_ORIGIN !== PRODUCTION_API_ORIGIN) {
      throw new Error(`A production build must use EXPO_PUBLIC_API_ORIGIN=${PRODUCTION_API_ORIGIN}.`);
    }
    if (!env.EXPO_PUBLIC_SUPABASE_URL?.startsWith("https://") || !env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
      throw new Error("A production build needs EXPO_PUBLIC_SUPABASE_URL (https) and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.");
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
      "expo-router",
      "expo-font",
      // The camera is A2; the permission is declared now so the config is final. Never the microphone.
      ["expo-camera", { cameraPermission: CAMERA_PERMISSION, microphonePermission: false, recordAudioAndroid: false }],
      // No Face ID prompt, and no Android backup of the keychain-held key (allowBackup is off anyway).
      ["expo-secure-store", { faceIDPermission: false, configureAndroidBackup: false }],
    ],
    experiments: { typedRoutes: true },
  };
};
