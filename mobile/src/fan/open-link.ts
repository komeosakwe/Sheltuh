import * as WebBrowser from "expo-web-browser";
import { useCallback, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Said when a link couldn't open (no browser, or it isn't https). */
export const LINK_FAILED_MESSAGE = "Couldn’t open that link. Try again.";

/** Only an https link ever opens (a host's or organiser's own text and links): anything else isn't one. */
export function isHttpsLink(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https:\/\/[^\s/?#]/.test(url);
}

/**
 * Opens an https link in the in-app browser (SFSafariViewController, Chrome Custom Tabs), so it never leaves the
 * app or reaches another app's handler. Rejects for anything that isn't https, or when no browser would open it.
 */
export async function openInAppBrowser(url: string): Promise<void> {
  if (!isHttpsLink(url)) throw new Error("Not an https link.");
  await WebBrowser.openBrowserAsync(url);
}

/**
 * `open(url)`, and the words to show while the last one failed (cleared by the next try). A failure is also said,
 * each time (iOS has no live regions, and a repeat failure leaves the shown words unchanged).
 */
export function useOpenLink(): { open: (url: string) => void; error: string | null } {
  const [error, setError] = useState<string | null>(null);
  const open = useCallback((url: string) => {
    setError(null);
    openInAppBrowser(url).catch(() => {
      setError(LINK_FAILED_MESSAGE);
      AccessibilityInfo.announceForAccessibility(LINK_FAILED_MESSAGE);
    });
  }, []);
  return { open, error };
}
