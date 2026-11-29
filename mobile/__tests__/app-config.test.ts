import type { ConfigContext } from "expo/config";
import appConfig, { assertReleaseEnv, CAMERA_PERMISSION, PRODUCTION_API_ORIGIN } from "../app.config";

const PUBLIC = {
  EXPO_PUBLIC_API_ORIGIN: PRODUCTION_API_ORIGIN,
  EXPO_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abc",
};

describe("app.config.ts", () => {
  it("is Sheltüh, au.com.sheltuh.app, portrait, phone only, no backups, and declares the camera but never the microphone", () => {
    const config = appConfig({ config: {} } as ConfigContext);
    expect(config).toMatchObject({
      name: "Sheltüh",
      slug: "sheltuh",
      scheme: "au.com.sheltuh.app",
      orientation: "portrait",
      ios: { bundleIdentifier: "au.com.sheltuh.app", supportsTablet: false, config: { usesNonExemptEncryption: false } },
      android: { package: "au.com.sheltuh.app", allowBackup: false },
    });
    expect(config.android?.blockedPermissions).toContain("android.permission.RECORD_AUDIO");
    expect(config.plugins).toContainEqual([
      "expo-camera",
      { cameraPermission: CAMERA_PERMISSION, microphonePermission: false, recordAudioAndroid: false },
    ]);
    expect(CAMERA_PERMISSION).toBe("Sheltüh uses the camera to scan ticket QR codes at your event’s door.");
  });

  it("lets a production build use only the production API", () => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production" })).not.toThrow();
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_API_ORIGIN: "https://preview.sheltuh.com.au" })).toThrow(
      /production build must use EXPO_PUBLIC_API_ORIGIN=https:\/\/sheltuh\.com\.au/,
    );
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_API_ORIGIN: undefined })).toThrow();
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" })).toThrow();
    // Development and preview may point anywhere (a dev server on the local network).
    expect(() => assertReleaseEnv({ ...PUBLIC, EAS_BUILD_PROFILE: "preview", EXPO_PUBLIC_API_ORIGIN: "http://192.168.1.20:3000" })).not.toThrow();
    expect(() => assertReleaseEnv({})).not.toThrow();
  });

  it.each(["sb_secret_abc", "sk_live_abc", "sk_test_abc", "rk_live_abc", "whsec_abc"])("refuses %s in any public value, whatever the profile", (secret) => {
    expect(() => assertReleaseEnv({ ...PUBLIC, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret })).toThrow(/server-only secret/);
  });
});
