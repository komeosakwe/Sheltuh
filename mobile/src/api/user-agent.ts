/**
 * The app's user-agent for every API request: "Sheltuh-app/0.1.0 (ios)". The API counts a view only from a real
 * client, and reads an empty user-agent, or one naming okhttp (Android's default), as a bot
 * (lib/server/handlers/event-views.ts); this names the app instead. Nothing about the person or the phone.
 */
export function appUserAgent(version: string | null | undefined, os: string): string {
  const platform = os === "ios" || os === "android" ? os : "other";
  return `Sheltuh-app/${version && /^[0-9A-Za-z.+-]+$/.test(version) ? version : "0"} (${platform})`;
}
