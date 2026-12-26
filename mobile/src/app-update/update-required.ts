import { useSyncExternalStore } from "react";

/**
 * The server no longer answers this version (426 `app_update_required`; the web's lib/server/app-min-version.ts):
 * from the first such answer until the app is next opened, the whole app is UpdateScreen (src/app/_layout.tsx).
 */
export interface UpdateRequired {
  /** This phone's store listing, when the server knows it. */
  storeUrl: string | null;
}

let required: UpdateRequired | null = null;
const listeners = new Set<() => void>();

/** Only a store's own page: never another address the answer might carry. */
function storeUrlOf(value: unknown): string | null {
  return typeof value === "string" && /^https:\/\/(apps\.apple\.com|play\.google\.com)\//.test(value) ? value : null;
}

export const updateRequired = {
  /** Notes an API error answer that asks for an update; any other changes nothing. */
  note(status: number, body: Record<string, unknown> | undefined): void {
    if (required || status !== 426 || body?.code !== "app_update_required") return;
    required = { storeUrl: storeUrlOf(body.storeUrl) };
    for (const listener of listeners) listener();
  },
  get: (): UpdateRequired | null => required,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** Tests. */
  clear(): void {
    required = null;
    for (const listener of listeners) listener();
  },
};

export function useUpdateRequired(): UpdateRequired | null {
  return useSyncExternalStore(updateRequired.subscribe, updateRequired.get, updateRequired.get);
}
