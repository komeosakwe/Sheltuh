import * as WebBrowser from "expo-web-browser";
import { useEffect } from "react";

/**
 * A sheltuh.com.au page that reached the app but isn't one it shows (src/fan/deep-link.ts), opened in the in-app
 * browser once the app is on screen: the link that launched the app arrives before any screen could present one.
 * expo-web-browser, never Linking.openURL, which on Android could hand an app link straight back to the app.
 */
let pending: string | null = null;
let openNow: (() => void) | null = null;

/** Opens `url` in the in-app browser as soon as the app is mounted (at once if it already is). The latest wins. */
export function openSiteLinkSoon(url: string): void {
  pending = url;
  openNow?.();
}

/** Mounted once, in the root layout: opens the page a link left waiting, and any that comes later. */
export function useSiteLinks(): void {
  useEffect(() => {
    const open = () => {
      const url = pending;
      pending = null;
      // A failure (another browser already showing) leaves the person on Scene, where the link already took them.
      if (url) WebBrowser.openBrowserAsync(url).catch(() => undefined);
    };
    openNow = open;
    open();
    return () => {
      if (openNow === open) openNow = null;
    };
  }, []);
}
