import type { ExpoConfig } from "expo/config";

/**
 * "Version 0.1.0", with this platform's build number when the config has one ("Version 0.1.0 (12)"), for support.
 * Null without a version.
 */
export function versionLine(config: Pick<ExpoConfig, "version" | "ios" | "android"> | null | undefined, os: string): string | null {
  if (!config?.version) return null;
  const build = os === "ios" ? config.ios?.buildNumber : os === "android" ? config.android?.versionCode : undefined;
  return build === undefined || build === "" ? `Version ${config.version}` : `Version ${config.version} (${build})`;
}
