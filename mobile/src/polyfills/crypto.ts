import { getRandomValues } from "expo-crypto";

/**
 * Hermes has no Web Crypto. Supabase's auth reads `crypto.getRandomValues` for its PKCE verifier and flow ids,
 * so it gets expo-crypto's (the platform's secure generator). `crypto.subtle` is deliberately left out: Supabase
 * then sends a plain PKCE challenge, which doesn't matter for email and password sign-in or a reset by emailed
 * code (the emailed code is what's checked), and a partial `subtle` would defeat Supabase's own checks for it.
 * Request ids for scans come from expo-crypto's randomUUID directly (lib/check-in/unresolved-scans.ts takes one).
 */
const scope = globalThis as unknown as { crypto?: { getRandomValues?: unknown } };
scope.crypto ??= {};
if (typeof scope.crypto.getRandomValues !== "function") scope.crypto.getRandomValues = getRandomValues;
