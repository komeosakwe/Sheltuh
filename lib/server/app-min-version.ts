import { APP_STORE_LINKS } from "@/lib/door-app";
import { errorJson } from "./http";

/**
 * Old versions of the native app (docs/architecture.md, "Old app versions"): while APP_MIN_VERSION (.env.example) is
 * a version like "1.2.0", the API answers the app's older ones 426 `app_update_required`, before anything is read or
 * changed, and the app shows a full screen with a store button (mobile/src/app-update/). Unset, or not a version:
 * no minimum.
 *
 * Only a request whose user-agent is the app's own (mobile/src/api/user-agent.ts: "Sheltuh-app/1.0.0 (ios)") is ever
 * refused, so never the website, a webhook or a scheduled job. It isn't a security control (anyone can send any
 * user-agent). The refusal is `private, no-store` like every error; a public answer already in the CDN's copy can
 * still reach an old app for up to its minute, and its next request is refused.
 */
const APP_USER_AGENT = /^Sheltuh-app\/(\d{1,9}(?:\.\d{1,9}){0,3})[0-9A-Za-z.+-]* \((ios|android|other)\)$/;
const VERSION = /^\d{1,9}(?:\.\d{1,9}){0,3}$/;

export const UPDATE_REQUIRED = "Update the Sheltüh app to keep using it.";

/** Whether `version` is before `minimum`, number by number (a missing one is 0: 1.2 is 1.2.0). */
function isBefore(version: string, minimum: string): boolean {
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

/** The 426 for an app version below the minimum, or null: go on. `storeUrl`: its store listing, once it's published. */
export function refuseOldApp(req: Request): Response | null {
  const minimum = process.env.APP_MIN_VERSION?.trim();
  if (!minimum || !VERSION.test(minimum)) return null;
  const app = APP_USER_AGENT.exec(req.headers.get("user-agent") ?? "");
  if (!app || !isBefore(app[1], minimum)) return null;
  const storeUrl = app[2] === "ios" ? APP_STORE_LINKS.appStore : app[2] === "android" ? APP_STORE_LINKS.googlePlay : null;
  return errorJson(426, { error: UPDATE_REQUIRED, code: "app_update_required", ...(storeUrl ? { storeUrl } : {}) });
}
