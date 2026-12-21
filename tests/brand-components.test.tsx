// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import Link from "next/link";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DotsMark, { DotsLoader } from "@/components/brand/DotsMark";
import UMark from "@/components/brand/UMark";
import Wordmark from "@/components/brand/Wordmark";
import { DOTS_MARK, U_MARK, WORDMARK, WORDMARK_LOWERCASE, type BrandMark } from "@/components/brand/marks";
import Footer from "@/components/Footer";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { resetInstallDismissedForTests } from "@/lib/pwa/install";
import { UA } from "./test-utils/user-agents";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

afterEach(cleanup);

const root = path.resolve(import.meta.dirname, "..");

/** The path commands, in order, and the coordinates rounded to 0.01, as marks.ts stores them. */
function shape(d: string) {
  return {
    commands: d.replace(/[^MLCZ]/g, ""),
    numbers: (d.match(/-?\d*\.?\d+/g) ?? []).map((n) => Math.round(Number(n) * 100) / 100),
  };
}

describe("brand marks (components/brand/marks.ts)", () => {
  it.each([
    ["sheltuh-wordmark.svg", WORDMARK],
    ["sheltuh-wordmark-lowercase.svg", WORDMARK_LOWERCASE],
    ["sheltuh-u.svg", U_MARK],
    ["sheltuh-dots.svg", DOTS_MARK],
  ] as [string, BrandMark][])("match the official vector public/brand/%s", (file, mark) => {
    const svg = readFileSync(path.join(root, "public", "brand", file), "utf8");
    expect(mark.viewBox).toBe(svg.match(/viewBox="([^"]+)"/)?.[1]);
    const official = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => shape(match[1]));
    expect(mark.paths.map(shape)).toEqual(official);
    const [, , width, height] = mark.viewBox.split(" ").map(Number);
    expect(mark.ratio).toBeCloseTo(width / height, 2);
  });
});

describe("logo components", () => {
  it("are decorative by default, so the name sits on the parent link", () => {
    const { container } = render(
      <Link href="/" aria-label="Sheltüh home">
        <Wordmark className="h-5 w-auto" />
      </Link>,
    );
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("focusable", "false");
    expect(svg).toHaveAttribute("fill", "currentColor");
    expect(svg).toHaveAttribute("viewBox", WORDMARK.viewBox);
    expect(screen.getByRole("link", { name: "Sheltüh home" })).toBeInTheDocument();
  });

  it("take an accessible name when they stand alone", () => {
    render(
      <>
        <Wordmark label="Sheltüh" />
        <Wordmark lowercase label="sheltüh lowercase" />
        <UMark label="Sheltüh ü" />
        <DotsMark label="Two dots" />
      </>,
    );
    expect(screen.getByRole("img", { name: "Sheltüh" })).toHaveAttribute("viewBox", WORDMARK.viewBox);
    expect(screen.getByRole("img", { name: "sheltüh lowercase" })).toHaveAttribute("viewBox", WORDMARK_LOWERCASE.viewBox);
    expect(screen.getByRole("img", { name: "Sheltüh ü" })).toHaveAttribute("viewBox", U_MARK.viewBox);
    expect(screen.getByRole("img", { name: "Two dots" })).toHaveAttribute("viewBox", DOTS_MARK.viewBox);
  });

  it("keep the mark's proportions: the size attributes are the viewBox's", () => {
    const { container } = render(<UMark />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("width", "66.741");
    expect(svg).toHaveAttribute("height", "100.391");
  });
});

describe("DotsMark", () => {
  it("sizes by width (xs 12px … lg 64px) and moves the dots together when joined", () => {
    const { container } = render(
      <>
        <DotsMark size="xs" />
        <DotsMark size="lg" joined />
      </>,
    );
    const [apart, joined] = Array.from(container.querySelectorAll("svg"));
    expect(apart).toHaveClass("w-3", "h-auto");
    expect(apart.querySelector("path")).not.toHaveAttribute("transform");
    expect(joined).toHaveClass("w-16");
    expect(joined).toHaveAttribute("data-joined");
    expect(Array.from(joined.querySelectorAll("path")).map((p) => p.getAttribute("transform"))).toEqual([
      "translate(12.5 0)",
      "translate(-12.5 0)",
    ]);
  });

  it("DotsLoader shows its label, and is a status region only when asked to announce", () => {
    const { rerender } = render(<DotsLoader label="Confirming your order" />);
    expect(screen.getByText("Confirming your order…")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<DotsLoader label="Confirming your order" announce />);
    expect(screen.getByRole("status")).toHaveTextContent("Confirming your order…");
  });
});

describe("Footer", () => {
  // The weekly email's sign-up on (NEXT_PUBLIC_NEWSLETTER), as it will be once launched; one test below has it off.
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_NEWSLETTER", "1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["", "0", "true"])("has no weekly email sign-up while NEXT_PUBLIC_NEWSLETTER is %j (not 1)", (value) => {
    vi.stubEnv("NEXT_PUBLIC_NEWSLETTER", value);
    const { container } = render(<Footer />);
    expect(container.querySelector("[data-newsletter-signup]")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Email" })).toBeNull();
    // Nothing else changes: the © line is still the footer's last line.
    expect(screen.getByText(`© ${new Date().getFullYear()} Sheltüh`)).toBeInTheDocument();
  });

  // Latte's 1120 footer frames: the orange wordmark 151 × 34 at every width (owner, 22 Oct 2026: never full width).
  it("is an ink section with the decorative orange wordmark, 34px tall at every width; no legal row (the 1201 frames)", () => {
    const { container } = render(<Footer />);
    const footer = container.querySelector("footer");
    expect(footer).toHaveAttribute("data-surface", "ink");
    const wordmark = footer?.querySelector(`svg[viewBox="${WORDMARK.viewBox}"]`);
    expect(wordmark).toHaveAttribute("aria-hidden", "true");
    expect(wordmark).toHaveClass("text-signal", "h-8.5", "w-auto");
    expect(wordmark?.getAttribute("class")).not.toMatch(/(?:^|\s)(?:sm|md|lg|xl):h-/);
    expect(wordmark).not.toHaveClass("w-full");
    // Latte's 1201 "Site footer" (769:12532) has no bottom row: the legal links are Our company's.
    expect(screen.queryByRole("navigation", { name: "Legal" })).toBeNull();
    // The only rule inside is the one over the weekly email's sign-up (not a legal row: no links but its Privacy Policy).
    expect([...(footer?.querySelectorAll(".border-t") ?? [])]).toEqual([footer?.querySelector("[data-newsletter-signup]")]);
  });

  it("ends with the © line on its own, this year's, quietly in Mono/S grey, 48 below everything, not in a nav (the owner's call)", () => {
    const { container } = render(<Footer />);
    const line = screen.getByText(`© ${new Date().getFullYear()} Sheltüh`);
    expect(line.tagName).toBe("P");
    expect(line).toHaveClass("font-mono", "text-xs", "leading-4", "font-normal", "text-footer-label", "mt-12", "min-h-6");
    expect(line.closest("nav")).toBeNull();
    expect(line.querySelector("a")).toBeNull();
    // The foot of the footer: the last thing in it, after Contact Sheltüh, with no rule above it.
    const inner = container.querySelector("footer")?.firstElementChild;
    expect(inner?.lastElementChild).toBe(line);
    const contact = screen.getByRole("navigation", { name: "Contact Sheltüh" });
    expect(contact.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line).not.toHaveClass("border-t");
    expect(screen.getAllByText(/©/)).toHaveLength(1);
  });

  it("keeps the proposal's columns, Fan support first, then Explore, Our company (with the legal links) and Contact Sheltüh", () => {
    render(<Footer />);
    const groups = screen.getAllByRole("navigation").map((nav) => nav.getAttribute("aria-label"));
    expect(groups).toEqual(["Fan support", "Explore", "Our company", "Contact Sheltüh"]);
    const links = (name: string) =>
      within(screen.getByRole("navigation", { name }))
        .getAllByRole("link")
        .map((a) => [a.getAttribute("aria-label") ?? a.textContent, a.getAttribute("href")]);
    expect(links("Fan support")).toEqual([
      ["Help & FAQs", "/help"],
      ["Request a refund", "/refunds"],
      ["Contact support", `mailto:${SUPPORT_EMAIL}`],
    ]);
    expect(links("Explore")).toEqual([
      ["All events", "/events"],
      ["Nearby", "/map"],
      ["For organisers", "/organisers/apply"],
    ]);
    // The frames' two, then the legal links (Privacy Act, ACL: reachable from every page), as its links.
    expect(links("Our company")).toEqual([
      ["About Sheltüh", "/about"],
      ["Become a partner", "/partners"],
      ["Privacy Policy", "/privacy"],
      ["Terms of Use", "/terms"],
      ["Purchase Terms", "/purchase-terms"],
    ]);
    // Latte's 1120 set and order: LinkedIn, Instagram (Sheltüh's own, owner 13 Nov 2026), then email, each named for
    // screen readers, the socials opening a new tab. No TikTok: Latte's frames don't have it.
    expect(links("Contact Sheltüh")).toEqual([
      ["Sheltüh on LinkedIn (opens in a new tab)", "https://www.linkedin.com/company/sheltuh/"],
      ["Sheltüh on Instagram (opens in a new tab)", "https://www.instagram.com/findsheltuh/"],
      [`Email ${SUPPORT_EMAIL}`, `mailto:${SUPPORT_EMAIL}`],
    ]);
    expect(screen.queryByRole("link", { name: /TikTok/ })).toBeNull();
    for (const social of within(screen.getByRole("navigation", { name: "Contact Sheltüh" })).getAllByRole("link").slice(0, 2)) {
      expect(social).toHaveAttribute("target", "_blank");
      expect(social).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("keeps the campaign line (heard as one sentence), Label/Nav (Medium 18/1.3, the 1201 frames), under the wordmark", () => {
    const { container } = render(<Footer />);
    const line = screen.getByText("Where is your Sheltüh?").closest("p");
    expect(line).toHaveClass("label-header");
    expect(line).not.toHaveClass("font-semibold");
    expect(line).not.toHaveClass("display-lg");
    const wordmark = container.querySelector(`svg[viewBox="${WORDMARK.viewBox}"]`);
    if (!line || !wordmark) throw new Error("campaign line or wordmark missing");
    expect(wordmark.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has the weekly email's sign-up after Contact Sheltüh and before the © line, over a 1px rule", () => {
    render(<Footer />);
    const signup = screen.getByRole("region", { name: "What’s on each week" });
    expect(signup).toHaveClass("border-t", "border-footer-line", "mt-12");
    const contact = screen.getByRole("navigation", { name: "Contact Sheltüh" });
    const copyright = screen.getByText(`© ${new Date().getFullYear()} Sheltüh`);
    expect(contact.compareDocumentPosition(signup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(signup.compareDocumentPosition(copyright) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("holds the Theme switch under the campaign line, before the columns", () => {
    render(<Footer />);
    const theme = screen.getByRole("group", { name: "Theme" });
    const line = screen.getByText("Where is your Sheltüh?");
    expect(line.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const support = screen.getByRole("navigation", { name: "Fan support" });
    expect(theme.compareDocumentPosition(support) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows every link without expanding anything: no disclosures, Mono/S labels, Body/S (14/1.3) rows 8 apart with 24px targets, three groups in a row with Contact below, then one row", () => {
    const { container } = render(<Footer />);
    // The only buttons are the theme switch's two and the weekly email's Sign up.
    expect(
      within(container)
        .queryAllByRole("button")
        .filter((b) => !b.closest("[data-theme-switch]"))
        .map((b) => [b.textContent, b.closest("[data-newsletter-signup]") !== null]),
    ).toEqual([["Sign up", true]]);
    for (const name of ["Fan support", "Explore", "Our company"]) {
      const nav = screen.getByRole("navigation", { name });
      expect(within(nav).getByRole("list").className).not.toMatch(/(?:^|\s)hidden(?:\s|$)/);
      // Latte's column label: IBM Plex Mono Regular 12 in text/disabled (#a3a3a3).
      expect(within(nav).getByText(name)).toHaveClass("font-mono", "text-xs", "leading-4", "font-normal", "text-footer-label");
      expect(within(nav).getByText(name)).not.toHaveClass("eyebrow");
      // 8 between rows, at every width.
      expect(within(nav).getByRole("list")).toHaveClass("flex", "flex-col", "gap-2");
      // Body/S as the 1201 frames set it (14/1.3) at every width, block-level; 3px of padding each way (cancelled by
      // the margin, so the rhythm holds) makes a 24px-tall target (WCAG 2.5.8).
      for (const link of within(nav).getAllByRole("link")) {
        expect(link).toHaveClass("text-sm", "leading-[1.3]", "font-normal", "block", "py-[3px]", "-my-[3px]");
        expect(link).not.toHaveClass("body-m", "min-h-11");
      }
    }
    // LinkedIn, Instagram and email: 40px tiles 8 apart in Latte's light grey, each a 26px icon (in the frames' 28px
    // icon frame), decorative (the label names it).
    const contact = screen.getByRole("navigation", { name: "Contact Sheltüh" });
    expect(within(contact).getByText("Contact Sheltüh")).toHaveClass("font-mono", "text-footer-label");
    expect(within(contact).getByRole("list")).toHaveClass("gap-2");
    for (const icon of within(contact).getAllByRole("link")) {
      expect(icon).toHaveClass("size-10", "text-footer-icon");
      expect(icon.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      expect(icon.querySelector("svg")).toHaveClass("size-[26px]");
    }
    // Figma 1120 (mobile footer): Fan support, Explore and Our company side by side in one row, spread across the
    // width; Contact Sheltüh on its own row below, 24 between them. From lg (Latte's 1440) the row dissolves
    // (display: contents) into the footer's row: the brand block takes the free width, each column as wide as its
    // words, 64 apart.
    const row = screen.getByRole("navigation", { name: "Fan support" }).parentElement;
    expect(row).toHaveClass("flex", "justify-between", "lg:contents");
    expect([...(row?.children ?? [])].map((nav) => nav.getAttribute("aria-label"))).toEqual(["Fan support", "Explore", "Our company"]);
    const main = row?.parentElement;
    expect(main).toHaveClass("flex", "flex-col", "gap-6", "lg:flex-row", "lg:gap-16");
    expect(main?.firstElementChild).toHaveClass("lg:flex-1");
    expect(main?.lastElementChild).toBe(contact);
    for (const nav of [...(row?.children ?? []), contact]) expect(nav).toHaveClass("lg:shrink-0");
  });

  describe("the install action", () => {
    afterEach(() => {
      resetInstallDismissedForTests();
      window.localStorage.clear();
      vi.restoreAllMocks();
      Reflect.deleteProperty(window, "matchMedia");
    });

    it("is one quiet line under the campaign line, after it and before the link groups, with text buttons", () => {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })) as unknown as typeof window.matchMedia;
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(UA.androidChrome);
      render(<Footer />);
      act(() => {
        window.dispatchEvent(
          Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
            prompt: vi.fn(async () => undefined),
            userChoice: Promise.resolve({ outcome: "dismissed", platform: "web" }),
          }),
        );
      });
      const offer = screen.getByRole("group", { name: "Get Sheltüh on your home screen" });
      const note = document.querySelector('[data-campaign-line]') as HTMLElement;
      const firstGroup = screen.getByRole("navigation", { name: "Fan support" });
      expect(note.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(offer.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      for (const name of ["Install", "No thanks"]) {
        const button = within(offer).getByRole("button", { name });
        expect(button).toHaveClass("min-h-11", "text-sm", "underline");
        expect(button.className).not.toMatch(/\bbtn/);
      }
    });
  });
});
