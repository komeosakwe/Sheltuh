// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import Link from "next/link";
import { afterEach, describe, expect, it, vi } from "vitest";
import SearchBar from "@/components/SearchBar";

/**
 * The desktop header's search (components/SearchBar.tsx `inHeader`, from 1024px): a search icon that grows into the
 * 1203 frames' bar (953:7388). The owner's request, Dec 2026.
 */

const css = readFileSync(path.join(__dirname, "..", "app/globals.css"), "utf8");

/** A matchMedia whose "(width >= 64rem)" answer the test sets, firing `change` like a browser. */
function stubWidth(wide: boolean) {
  const listeners = new Set<() => void>();
  const state = { wide };
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(width >= 64rem)" ? state.wide : false;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return {
    set(next: boolean) {
      state.wide = next;
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}

function rect(left: number, width: number, top = 0, height = 40): DOMRect {
  return { left, width, top, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
}

/** The header row around it: the wordmark link, then the search's slot, then a link after it (Sign in). */
function renderHeaderSearch() {
  render(
    <div data-header-row="">
      <Link href="/">Sheltüh home</Link>
      <div data-header-search-slot="">
        <SearchBar inHeader />
      </div>
      <Link href="/login">Sign in</Link>
    </div>,
  );
  const form = screen.getByRole("search", { name: "Search events" });
  const toggle = screen.getByRole("button", { name: "Search events" });
  const field = screen.getByRole("combobox", { name: "Search events" });
  return { form, toggle, field };
}

function open(toggle: HTMLElement) {
  // A click that isn't default-prevented would also open the phone's search sheet (its popoverTarget).
  let notPrevented = true;
  act(() => {
    notPrevented = fireEvent.click(toggle);
  });
  return notPrevented;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Header search, from lg", () => {
  it("is a search icon button named “Search events”, collapsed, controlling the bar", () => {
    stubWidth(true);
    const { form, toggle } = renderHeaderSearch();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", form.querySelector("[data-search-sheet]")?.id);
    // 44px, 40px with a fine pointer (brand-supplement.md §1.4).
    expect(toggle).toHaveClass("lg:size-11", "lg-fine:size-10");
    expect(toggle).not.toHaveClass("lg:invisible");
    expect(form).not.toHaveAttribute("data-expanded");
  });

  it("grows into the bar on a click, instead of opening the sheet, with focus in the field", () => {
    stubWidth(true);
    const { form, toggle, field } = renderHeaderSearch();
    expect(open(toggle)).toBe(false);
    expect(form).toHaveAttribute("data-expanded");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // Covered by the bar while it's open, so it isn't a stop for Tab.
    expect(toggle).toHaveClass("lg:invisible");
    expect(document.activeElement).toBe(field);
    // The 1203 frames' bar: 44px, radius 8, 4px inside (16 on the left), the 36px orange Search with the icon only.
    const bar = form.querySelector("[data-search-bar]");
    expect(bar).toHaveClass("lg:h-11", "lg:rounded-control", "lg:bg-card", "lg:py-1", "lg:pr-1", "lg:pl-4");
    const submit = screen.getByRole("button", { name: "Search" });
    expect(submit).toHaveAttribute("type", "submit");
    expect(submit).toHaveClass("btn-signal", "lg:size-9");
    expect(form).toHaveAttribute("action", "/search");
  });

  it("closes on Escape (after a first Escape has closed the suggestions) and puts focus back on the icon", () => {
    stubWidth(true);
    const { form, toggle, field } = renderHeaderSearch();
    open(toggle);
    // The empty, focused field shows its suggestions: the first Escape closes only those, as in the phone's sheet.
    expect(field).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toHaveAttribute("aria-expanded", "false");
    expect(form).toHaveAttribute("data-expanded");
    fireEvent.keyDown(field, { key: "Escape" });
    expect(form).not.toHaveAttribute("data-expanded");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveClass("lg:invisible");
    expect(document.activeElement).toBe(toggle);
  });

  it("closes on a press outside while nothing is typed, and stays open once something is", () => {
    stubWidth(true);
    const { form, toggle, field } = renderHeaderSearch();
    open(toggle);
    fireEvent.pointerDown(field);
    expect(form).toHaveAttribute("data-expanded");
    fireEvent.change(field, { target: { value: "jazz" } });
    fireEvent.pointerDown(document.body);
    expect(form).toHaveAttribute("data-expanded");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.pointerDown(document.body);
    expect(form).not.toHaveAttribute("data-expanded");
  });

  it("gives focus back to the icon when a press outside leaves it nowhere", async () => {
    stubWidth(true);
    const { toggle, field } = renderHeaderSearch();
    open(toggle);
    act(() => {
      fireEvent.pointerDown(document.body);
      field.blur();
    });
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement).toBe(toggle);
  });

  it("closes when focus leaves it with nothing typed, without pulling focus back; with a query it stays open", () => {
    stubWidth(true);
    const { form, toggle, field } = renderHeaderSearch();
    const signIn = screen.getByRole("link", { name: "Sign in" });
    open(toggle);
    fireEvent.change(field, { target: { value: "jazz" } });
    fireEvent.blur(field, { relatedTarget: signIn });
    expect(form).toHaveAttribute("data-expanded");
    fireEvent.change(field, { target: { value: "" } });
    act(() => signIn.focus());
    fireEvent.blur(field, { relatedTarget: signIn });
    expect(form).not.toHaveAttribute("data-expanded");
    expect(document.activeElement).toBe(signIn);
    // Moving within it (to Where, to Search) keeps it open.
    open(toggle);
    fireEvent.blur(field, { relatedTarget: screen.getByRole("button", { name: "Search" }) });
    expect(form).toHaveAttribute("data-expanded");
  });

  it("closes when the window narrows below lg", () => {
    const media = stubWidth(true);
    const { form, toggle } = renderHeaderSearch();
    open(toggle);
    expect(form).toHaveAttribute("data-expanded");
    media.set(false);
    expect(form).not.toHaveAttribute("data-expanded");
    expect(toggle).not.toHaveAttribute("aria-expanded");
  });

  it("is centred in the room between the places and the account area where 560px fit, else laid over the places", () => {
    stubWidth(true);
    const { form, toggle } = renderHeaderSearch();
    const logo = screen.getByRole("link", { name: "Sheltüh home" });
    vi.spyOn(logo, "getBoundingClientRect").mockReturnValue(rect(64, 89));
    vi.spyOn(toggle, "getBoundingClientRect").mockReturnValue(rect(1049, 40));
    const box = vi.spyOn(form, "getBoundingClientRect").mockReturnValue(rect(512, 577));
    open(toggle);
    // 1440: grows from the icon (537px in the form) to 560px, centred.
    expect(form.style.getPropertyValue("--header-search-from-left")).toBe("537px");
    expect(form.style.getPropertyValue("--header-search-from-width")).toBe("40px");
    expect(form.style.getPropertyValue("--header-search-left")).toBe("8.5px");
    expect(form.style.getPropertyValue("--header-search-width")).toBe("560px");
    expect(form).not.toHaveAttribute("data-overlay");
    fireEvent.keyDown(form, { key: "Escape" });
    // A narrow room (1100, or an admin's long account area): right-aligned at the icon, over the places, never past
    // the wordmark (24px after it).
    box.mockReturnValue(rect(420, 412));
    vi.spyOn(toggle, "getBoundingClientRect").mockReturnValue(rect(792, 40));
    open(toggle);
    expect(form.style.getPropertyValue("--header-search-width")).toBe("560px");
    expect(form.style.getPropertyValue("--header-search-left")).toBe("-148px");
    expect(form).toHaveAttribute("data-overlay");
    fireEvent.keyDown(form, { key: "Escape" });
    box.mockReturnValue(rect(300, 200));
    open(toggle);
    // 500 - (64 + 89 + 24) = 323px: as wide as fits between the wordmark and the icon's right edge.
    expect(form.style.getPropertyValue("--header-search-width")).toBe("323px");
    expect(form.style.getPropertyValue("--header-search-left")).toBe("-123px");
  });

  it("grows over about 240ms, ease-out, from the icon's box, and the contents fade in once there's room; no growing for reduced motion", () => {
    const rules = css.slice(css.indexOf("@media (width >= 64rem) {\n  [data-header-search] [data-search-bar]"));
    expect(rules).toMatch(/left: var\(--header-search-from-left[^;]*;\s*width: var\(--header-search-from-width[^;]*;\s*visibility: hidden;/);
    expect(rules).toMatch(/\[data-header-search\]\[data-expanded\] \[data-search-bar\] \{\s*left: var\(--header-search-left[^;]*;\s*width: var\(--header-search-width[^;]*;\s*visibility: visible;/);
    expect(rules).toMatch(/width 240ms cubic-bezier\(0\.2, 0, 0, 1\)/);
    expect(rules).toMatch(/\[data-header-search\]\[data-expanded\] \[data-search-bar\] > \* \{\s*opacity: 1;\s*transition: opacity 120ms ease-out 120ms;/);
    const reduced = rules.slice(rules.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const selector of [
      "[data-header-search] [data-search-bar],",
      "[data-header-search][data-expanded] [data-search-bar],",
      "[data-header-search][data-expanded] [data-search-bar] > * {",
      "[data-header-row]:has([data-header-search][data-expanded][data-overlay]) [data-header-places],",
    ]) {
      expect(reduced).toContain(selector);
    }
    expect(reduced).toMatch(/\{\s*transition: none;\s*\}/);
    expect(reduced).toMatch(/\[data-search-suggestions\] \{\s*animation: none;/);
  });

  it("is pinned to Light on the black header, its ring drawn around the whole bar in the header's white", () => {
    const rules = css.slice(css.indexOf("@media (width >= 64rem) {\n  [data-header-search] [data-search-bar]"));
    expect(rules).toMatch(/\[data-header-search\] \[data-search-bar\] \{\s*color-scheme: light;\s*--background: #ffffff;\s*--card: #ffffff;/);
    expect(rules).toMatch(/\[data-header-search\] \{\s*--header-search-ring: var\(--foreground\);/);
    expect(rules).toMatch(/:has\(input\[name="q"\]:focus-visible\) \{\s*outline: 2px solid var\(--header-search-ring\);/);
  });
});

describe("Header search, below lg (phones and tablets)", () => {
  it("stays the icon that opens the search sheet: the click isn't taken, and it has no expanded state of its own", () => {
    stubWidth(false);
    const { form, toggle } = renderHeaderSearch();
    expect(toggle).toHaveAttribute("popovertarget", form.querySelector("[data-search-sheet]")?.id);
    expect(toggle).not.toHaveAttribute("aria-expanded");
    expect(open(toggle)).toBe(true);
    expect(form).not.toHaveAttribute("data-expanded");
  });
});
