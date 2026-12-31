// @vitest-environment jsdom
import { cleanup, render, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Nav from "@/components/Nav";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("next/navigation", () => ({
  usePathname: () => "/events",
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));
// Next's Link, with the prefetch it was given written on the anchor (it prefetches only in production).
vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch,
    children,
    ...rest
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean | null; children: ReactNode }) => (
    <a href={href} data-prefetch={String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

/**
 * The header row's own links (not the search's, nor the avatar menu's, which show only when it's opened), by name:
 * what each was given for `prefetch`.
 */
function headerRowPrefetch(auth: AuthContextValue): Record<string, string | null> {
  const { container } = render(
    <FakeAuthProvider value={auth}>
      <NavAccountProvider>
        <Nav />
      </NavAccountProvider>
    </FakeAuthProvider>,
  );
  const row = container.querySelector<HTMLElement>("[data-header-row]");
  if (!row) throw new Error("header row not rendered");
  return Object.fromEntries(
    within(row)
      .getAllByRole("link", { hidden: true })
      .filter((link) => !link.closest("[role='search'], [popover]"))
      .map((link) => [link.getAttribute("aria-label") ?? link.textContent?.trim() ?? "", link.getAttribute("data-prefetch")]),
  );
}

describe("Header prefetching", () => {
  it("signed out: the places, the logo and Sign in prefetch as usual; For organisers doesn't", () => {
    expect(headerRowPrefetch(fakeAuthValue({ status: "signed-out", configured: true }))).toEqual({
      "Sheltuh home": "undefined",
      Discover: "undefined",
      Nearby: "undefined",
      Community: "undefined",
      "Sign in": "undefined",
      "For organisers": "false",
    });
  });

  it("signed in as an admin: Admin, For organisers and Messages don't prefetch", () => {
    const links = headerRowPrefetch(fakeAuthValue({ isAdmin: true }));
    expect(links).toMatchObject({ Discover: "undefined", Nearby: "undefined", Community: "undefined" });
    expect(links.Admin).toBe("false");
    expect(links["For organisers"]).toBe("false");
    const messages = Object.entries(links).find(([name]) => name.startsWith("Messages"));
    expect(messages?.[1]).toBe("false");
  });
});
