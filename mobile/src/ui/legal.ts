import * as WebBrowser from "expo-web-browser";
import { Linking } from "react-native";
import { appEnv, parseApiOrigin } from "~/config/env";

/** A page of the site the app's API is on (production: https://sheltuh.com.au). */
export function siteUrl(path: string): string {
  return `${parseApiOrigin(appEnv.apiOrigin) ?? "https://sheltuh.com.au"}${path}`;
}

export const privacyUrl = () => siteUrl("/privacy");
export const termsUrl = () => siteUrl("/terms");

/**
 * Opens a page of the site over the app, in the in-app browser: Done, or Back, is where they were. Without one (an
 * Android phone with no Custom Tabs), the phone's own browser.
 */
export function openSitePage(url: string): void {
  WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => undefined));
}
