import { Linking } from "react-native";
import { appEnv, parseApiOrigin } from "~/config/env";

/** A page of the site the app's API is on (production: https://sheltuh.com.au). */
export function siteUrl(path: string): string {
  return `${parseApiOrigin(appEnv.apiOrigin) ?? "https://sheltuh.com.au"}${path}`;
}

export const privacyUrl = () => siteUrl("/privacy");
export const termsUrl = () => siteUrl("/terms");

/** Opens a page of the site in the phone's browser (if none will open it, there's nothing more to do). */
export function openSitePage(url: string): void {
  Linking.openURL(url).catch(() => undefined);
}
