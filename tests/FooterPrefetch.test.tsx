// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Footer from "@/components/Footer";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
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

describe("Footer prefetching", () => {
  it("prefetches none of its page links: it's on every page and they're seldom followed", () => {
    render(<Footer />);
    const pageLinks = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("href")?.startsWith("/"));
    expect(pageLinks.map((link) => link.getAttribute("href"))).toEqual(
      expect.arrayContaining(["/help", "/events", "/map", "/about", "/privacy", "/terms"]),
    );
    for (const link of pageLinks) expect(link, link.getAttribute("href") ?? "").toHaveAttribute("data-prefetch", "false");
    // "For organisers" (OrganisersLink) too.
    expect(screen.getByRole("link", { name: "For organisers" })).toHaveAttribute("data-prefetch", "false");
  });
});
