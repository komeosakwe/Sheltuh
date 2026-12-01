/**
 * The build's three public values, and the checks on them shared by the app at run time and app.config.ts at
 * build time (so this file uses nothing from React Native). Read with literal `process.env.EXPO_PUBLIC_…` names:
 * Expo inlines exactly those into the bundle, so they must never be secrets.
 */
export interface AppEnv {
  apiOrigin: string | undefined;
  supabaseUrl: string | undefined;
  supabasePublishableKey: string | undefined;
}

export const appEnv: AppEnv = {
  apiOrigin: process.env.EXPO_PUBLIC_API_ORIGIN?.trim(),
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL?.trim(),
  supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim(),
};

/** A development build (Expo Go, `expo start`): only there may an origin be plain http. False at build time. */
export const IS_DEV_BUILD = typeof __DEV__ !== "undefined" && __DEV__;

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/** The only kind of Supabase key the app may hold. */
export const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9_-]+$/;

/** Three dot-separated base64url parts starting `eyJ`: a JWT (the legacy anon and service_role keys are JWTs). */
export const JWT_SHAPE = /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

/**
 * An origin as `https://host[:port]`, or null when it isn't one: https, or with `allowHttp` (development builds
 * only) plain http to this computer or the local network. No path, query or credentials.
 */
function parseOrigin(raw: string | undefined, allowHttp: boolean): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.protocol === "https:") return url.origin;
  if (allowHttp && url.protocol === "http:" && LOCAL_HOST.test(url.hostname)) return url.origin;
  return null;
}

/** Sheltüh's API origin (see parseOrigin). */
export function parseApiOrigin(raw: string | undefined, allowHttp: boolean = IS_DEV_BUILD): string | null {
  return parseOrigin(raw, allowHttp);
}

/** The Supabase project's URL (see parseOrigin). */
export function parseSupabaseUrl(raw: string | undefined, allowHttp: boolean = IS_DEV_BUILD): string | null {
  return parseOrigin(raw, allowHttp);
}

/** What's wrong with the publishable key, in words, or null when it's one. */
export function publishableKeyProblem(raw: string | undefined): string | null {
  const key = raw?.trim() ?? "";
  if (!key) return "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY isn’t set.";
  if (JWT_SHAPE.test(key)) {
    return "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is a JWT (a legacy key, and the service_role key is one too): use the sb_publishable_ key.";
  }
  if (!PUBLISHABLE_KEY_PATTERN.test(key)) return "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be the project’s sb_publishable_ key.";
  return null;
}

/** What's missing or wrong in the build's env, in words; empty when the app can run. */
export function envProblems(env: AppEnv, allowHttp: boolean = IS_DEV_BUILD): string[] {
  const problems: string[] = [];
  if (!parseApiOrigin(env.apiOrigin, allowHttp)) problems.push("EXPO_PUBLIC_API_ORIGIN isn’t an https address.");
  if (!parseSupabaseUrl(env.supabaseUrl, allowHttp)) problems.push("EXPO_PUBLIC_SUPABASE_URL isn’t an https address.");
  const keyProblem = publishableKeyProblem(env.supabasePublishableKey);
  if (keyProblem) problems.push(keyProblem);
  return problems;
}
