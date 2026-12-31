// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PricingRoute, { generateMetadata } from "@/app/pricing/page";
import { PLAN_TURN_MS } from "@/components/pricing/PlanCard";
import { COMPARE_NOTE, COMPARE_ROWS } from "@/components/pricing/pricing-content";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { describeBookingFeeShort } from "@/lib/fees";
import { formatAud } from "@/lib/format";
import { PRO_PRICE_CENTS } from "@/lib/plans";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** A visitor who hasn't asked for less motion (jsdom has no matchMedia, which the page reads as asked). */
function welcomeMotion() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-reduced-motion: no-preference)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

const switchTo = (name: "Pro" | "Enterprise") => within(screen.getByRole("group", { name: "Plan" })).getByRole("button", { name });
/** Which plan the switch says is chosen. */
const chosen = () =>
  within(screen.getByRole("group", { name: "Plan" }))
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent);
/** The plan card's panel for a plan, showing or not. */
const panel = (plan: "pro" | "enterprise") => {
  const found = document.querySelector<HTMLElement>(`[data-plan-panel="${plan}"]`);
  if (!found) throw new Error(`no ${plan} panel`);
  return found;
};
const turn = (times = 1) => act(() => vi.advanceTimersByTime(PLAN_TURN_MS * times));

describe("/pricing", () => {
  it("has one h1, the ticket fee lib/fees.ts charges, and Start hosting to the For organisers page", () => {
    render(<PricingRoute />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const title = screen.getByRole("heading", { level: 1, name: "Host for free." });
    const hero = title.parentElement;
    if (!hero) throw new Error("no hero");
    expect(hero).toHaveTextContent(`${describeBookingFeeShort()} per paid ticket.No fee on free tickets.`);
    expect(within(hero).getByRole("link", { name: "Start hosting" })).toHaveAttribute("href", "/organisers");
    expect(screen.getByRole("heading", { level: 2, name: "Compare the features" })).toBeInTheDocument();
  });

  it("types no price or fee of its own: the numbers come from lib/fees.ts and lib/plans.ts", () => {
    const dir = path.resolve(import.meta.dirname, "..", "components", "pricing");
    const files = readdirSync(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const code = readFileSync(path.join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/\d\s*%|A?\$\s*\d|\bcents\s*[:=]\s*\d/i);
    }
  });

  it("shows Pro first: the planned price from lib/plans.ts, what's planned, and an email to support as its one action", () => {
    render(<PricingRoute />);
    expect(chosen()).toEqual(["Pro"]);
    const pro = screen.getByRole("region", { name: "Pro" });
    expect(within(pro).getByText(formatAud(PRO_PRICE_CENTS))).toBeInTheDocument();
    expect(within(pro).getByText("a month incl. GST, planned price, coming soon")).toBeInTheDocument();
    expect(within(pro).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Everything in Free",
      "Sales pace",
      "Events side by side",
      "Returning buyers",
      "Sales by hour and weekday",
    ]);
    // The list's ticks are decoration: each item is only its words.
    expect(within(pro).queryByRole("img")).toBeNull();
    const links = within(pro).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName("Tell me when it’s ready");
    expect(links[0].getAttribute("href")).toMatch(new RegExp(`^mailto:${SUPPORT_EMAIL}\\?subject=Tell%20me%20when%20Pro%20is%20ready&`));
    // Enterprise is there for the switch, but out of reach and unread until it is chosen.
    expect(panel("pro")).not.toHaveAttribute("inert");
    expect(panel("enterprise")).toHaveAttribute("inert");
    expect(panel("enterprise")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("region", { name: "Enterprise" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Talk to us" })).toBeNull();
  });

  it("the switch turns the card to Enterprise and back, saying which is chosen with aria-pressed", () => {
    render(<PricingRoute />);
    expect(switchTo("Pro")).toHaveAttribute("aria-pressed", "true");
    expect(switchTo("Enterprise")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(switchTo("Enterprise"));
    expect(chosen()).toEqual(["Enterprise"]);
    const enterprise = screen.getByRole("region", { name: "Enterprise" });
    expect(within(enterprise).getByText("Let’s talk")).toBeInTheDocument();
    expect(within(enterprise).getByText("for venues and busy hosts, coming soon")).toBeInTheDocument();
    expect(enterprise).not.toHaveTextContent(/\$/);
    expect(within(enterprise).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Team logins with roles",
      "Reports by venue or promoter",
      "Settlement report per event",
    ]);
    const links = within(enterprise).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName("Talk to us");
    expect(links[0].getAttribute("href")).toMatch(new RegExp(`^mailto:${SUPPORT_EMAIL}\\?subject=Enterprise%20enquiry&`));
    expect(panel("enterprise")).not.toHaveAttribute("inert");
    expect(panel("pro")).toHaveAttribute("inert");
    expect(screen.queryByRole("region", { name: "Pro" })).toBeNull();

    fireEvent.click(switchTo("Pro"));
    expect(chosen()).toEqual(["Pro"]);
    expect(screen.getByRole("region", { name: "Pro" })).toBeInTheDocument();
  });

  it("turns to the other plan every 4 seconds until someone chooses one", () => {
    welcomeMotion();
    vi.useFakeTimers();
    render(<PricingRoute />);
    expect(PLAN_TURN_MS).toBe(4000);
    expect(chosen()).toEqual(["Pro"]);
    act(() => vi.advanceTimersByTime(PLAN_TURN_MS - 1));
    expect(chosen()).toEqual(["Pro"]);
    act(() => vi.advanceTimersByTime(1));
    expect(chosen()).toEqual(["Enterprise"]);
    expect(panel("pro")).toHaveAttribute("inert");
    turn();
    expect(chosen()).toEqual(["Pro"]);

    // Choosing the plan that's already showing stops it too.
    fireEvent.click(switchTo("Pro"));
    turn(5);
    expect(chosen()).toEqual(["Pro"]);
    fireEvent.click(switchTo("Enterprise"));
    turn(5);
    expect(chosen()).toEqual(["Enterprise"]);
  });

  it("waits while the pointer is over the card, and while keyboard focus is inside it", () => {
    welcomeMotion();
    vi.useFakeTimers();
    render(<PricingRoute />);
    const card = panel("pro").closest<HTMLElement>("[data-plan-card]");
    if (!card) throw new Error("no card");

    fireEvent.mouseEnter(card);
    turn(3);
    expect(chosen()).toEqual(["Pro"]);
    fireEvent.mouseLeave(card);
    turn();
    expect(chosen()).toEqual(["Enterprise"]);

    // A link someone has tabbed to never leaves from under them.
    const action = screen.getByRole("link", { name: "Talk to us" });
    act(() => action.focus());
    turn(3);
    expect(chosen()).toEqual(["Enterprise"]);
    expect(action).toHaveFocus();
    // Moving within the card keeps it waiting; leaving it lets it turn again.
    act(() => switchTo("Pro").focus());
    turn(2);
    expect(chosen()).toEqual(["Enterprise"]);
    act(() => screen.getByRole("link", { name: "Start hosting" }).focus());
    turn();
    expect(chosen()).toEqual(["Pro"]);
  });

  it("never turns by itself for a visitor who has asked for less motion", () => {
    // jsdom has no matchMedia: the page reads that as reduced motion, as it does on the server.
    vi.useFakeTimers();
    render(<PricingRoute />);
    turn(5);
    expect(chosen()).toEqual(["Pro"]);
    // The switch still works.
    fireEvent.click(switchTo("Enterprise"));
    expect(chosen()).toEqual(["Enterprise"]);
  });

  it("compares the plans and the other sites in one table, with every cell named", () => {
    render(<PricingRoute />);
    const table = screen.getByRole("table", { name: "Compare the features" });
    const heads = within(table).getAllByRole("columnheader");
    expect(heads.map((th) => th.textContent)).toEqual(["Feature", "Free Now", "Pro Coming soon", "Enterprise Coming soon", "Others Now"]);
    for (const th of heads) expect(th).toHaveAttribute("scope", "col");
    const rowHeads = within(table).getAllByRole("rowheader");
    expect(rowHeads).toHaveLength(COMPARE_ROWS.length);
    for (const th of rowHeads) expect(th).toHaveAttribute("scope", "row");

    /** A cell as it is heard: its tick's or dash's name, or its words. */
    const heard = (td: HTMLElement) => within(td).queryByRole("img")?.getAttribute("aria-label") ?? td.textContent;
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => [within(row).getByRole("rowheader").textContent, ...within(row).getAllByRole("cell").map(heard)]);
    expect(rows).toEqual([
      ["Creative events only", "Included", "Planned", "Planned", "Not included"],
      ["See who’s going", "Included", "Planned", "Planned", "Some"],
      ["List events ticketed elsewhere", "Included", "Planned", "Planned", "Some"],
      ["Promo codes and waitlists", "Included", "Planned", "Planned", "Included"],
      ["Your own page with followers", "Included", "Planned", "Planned", "Included"],
      ["Door scanner on your phone", "Included", "Planned", "Planned", "Included"],
      ["Sales, views and tracking links", "Included", "Planned", "Planned", "Included"],
      ["Sales pace and returning buyers", "Not included", "Planned", "Ask us", "Some"],
      ["Team logins and venue reports", "Not included", "Not included", "Planned", "Some"],
    ]);
    // Pro and Enterprise aren't on sale: nothing in their columns may read as included today.
    for (const row of rows) for (const later of row.slice(2, 4)) expect(later).not.toBe("Included");
    // A dash is named, not read out as a dash.
    expect(within(table).getAllByRole("img", { name: "Not included" })[0]).toHaveTextContent("–");

    // Who the others are, and what "Some" means, is tied to the table.
    expect(COMPARE_NOTE).toBe(
      "Others are Humanitix, Eventbrite and Luma, from their websites, December 2026. “Some” means at least one offers it.",
    );
    expect(table).toHaveAccessibleDescription(COMPARE_NOTE);
  });

  it("has its own title, canonical URL and the real fee in its description", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await generateMetadata(
      { params: Promise.resolve({}), searchParams: Promise.resolve({}) },
      Promise.resolve({}) as Parameters<typeof generateMetadata>[1],
    );
    expect(metadata.title).toBe("Event Ticketing Fees & Pricing | Sheltüh");
    expect(metadata.alternates).toEqual({ canonical: "https://sheltuh.test/pricing" });
    expect(metadata.description).toContain(describeBookingFeeShort());
  });
});
