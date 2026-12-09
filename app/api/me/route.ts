import { deleteMe } from "@/lib/server/handlers/account-deletion";
import { getMe } from "@/lib/server/handlers/me";
import { route } from "@/lib/server/route";

// A deletion's Sign in with Apple revocation runs after the response (Deps.defer): two requests to Apple of up to
// 5 seconds each (APPLE_TIMEOUT_MS, lib/server/apple-sign-in.ts), after a deletion of up to its 5-second lock timeout.
export const maxDuration = 60;

export const GET = route(getMe);
export const DELETE = route(deleteMe);
