import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { vi } from "vitest";

const listeners = new Set<() => void>();
/** Tells useSearchParams that history.pushState or replaceState was called, as Next does. */
export const addressChanged = () => {
  for (const changed of listeners) changed();
};

/** `useSearchParams` over jsdom's own address: `vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation)`. */
export const fakeNavigation = {
  useSearchParams() {
    const search = useSyncExternalStore(
      (changed) => {
        listeners.add(changed);
        window.addEventListener("popstate", changed);
        return () => {
          listeners.delete(changed);
          window.removeEventListener("popstate", changed);
        };
      },
      () => window.location.search,
    );
    return new URLSearchParams(search);
  },
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
};

/** Next's Link as the app router has it: a press asks `onNavigate` first. `vi.mock("next/link", async () => (await import("./test-utils/sales-navigation")).fakeLink)`. */
export const fakeLink = {
  default: ({ onNavigate, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { onNavigate?: (event: MouseEvent) => void }) => (
    <a
      {...props}
      onClick={(event) => {
        onClick?.(event);
        onNavigate?.(event);
      }}
    />
  ),
};
