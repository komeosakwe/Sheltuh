/**
 * The build's three public values (app.config.ts guards them). Read with literal `process.env.EXPO_PUBLIC_…`
 * names: Expo inlines exactly those into the bundle.
 */
export interface AppEnv {
  apiOrigin: string | undefined;
  supabaseUrl: string | undefined;
  supabasePublishableKey: string | undefined;
}

export const appEnv: AppEnv = {
  apiOrigin: process.env.EXPO_PUBLIC_API_ORIGIN,
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
  supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
};

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/**
 * The API origin as `https://host[:port]`, or null when it isn't one: https only, except plain http to this
 * computer or the local network (a dev server). No path, query or credentials.
 */
export function parseApiOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOCAL_HOST.test(url.hostname)) return url.origin;
  return null;
}

/** What's missing or wrong in the build's env, in words; empty when the app can run. */
export function envProblems(env: AppEnv): string[] {
  const problems: string[] = [];
  if (!parseApiOrigin(env.apiOrigin)) problems.push("EXPO_PUBLIC_API_ORIGIN isn’t an https address.");
  if (!env.supabaseUrl || !/^https?:\/\//.test(env.supabaseUrl)) problems.push("EXPO_PUBLIC_SUPABASE_URL isn’t set.");
  if (!env.supabasePublishableKey) problems.push("EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY isn’t set.");
  return problems;
}
