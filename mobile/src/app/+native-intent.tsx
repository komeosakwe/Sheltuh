import { resolveDeepLink } from "~/fan/deep-link";
import { openSiteLinkSoon } from "~/fan/site-link";

/**
 * Every URL the system opens the app with (universal and App Links, the app's own scheme), at launch (`initial`) or
 * while it runs, goes through the allowlist in src/fan/deep-link.ts: an event page or an organiser's page, otherwise
 * Scene. A sheltuh.com.au page the app doesn't show opens in the in-app browser. Never throws (a throw here can crash
 * the app): anything unexpected lands on Scene.
 */
export function redirectSystemPath(event: { path: string; initial: boolean }): string {
  try {
    // The same rules at launch and while running: `initial` changes only when a browser page can open (site-link.ts).
    const target = resolveDeepLink(event.path);
    if (target.openInBrowser) openSiteLinkSoon(target.openInBrowser);
    return target.path;
  } catch {
    return "/";
  }
}
