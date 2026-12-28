// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FREE_GROUPS } from "@/components/pricing/pricing-content";
import PricingRoute, { generateMetadata } from "@/app/pricing/page";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { calculateBookingFeeCents, describeBookingFee, describeBookingFeeShort } from "@/lib/fees";
import { formatAud } from "@/lib/format";
import { monthlyPrice, PRO_PRICE_CENTS } from "@/lib/plans";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const plan = (name: string) => screen.getByRole("region", { name });

describe("/pricing", () => {
  it("has one h1, heard plainly, and the three plans", () => {
    render(<PricingRoute />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("What does it cost you?");
    expect(within(plan("Free")).getByText("A$0 a month")).toBeInTheDocument();
    expect(within(plan("Pro")).getByText(monthlyPrice(PRO_PRICE_CENTS))).toBeInTheDocument();
    expect(plan("Enterprise")).toHaveTextContent("Let’s talk");
    expect(plan("Enterprise")).not.toHaveTextContent(/\$/);
  });

  it("states the fee charged by lib/fees.ts, the same on every plan", () => {
    render(<PricingRoute />);
    expect(plan("Free")).toHaveTextContent(`${describeBookingFeeShort()} per paid ticket. No fee on free tickets.`);
    const fee = plan("One ticket fee on every plan");
    expect(fee).toHaveTextContent(describeBookingFee());
    expect(fee).toHaveTextContent("The ticket fee is the same on Free, Pro and Enterprise. Free tickets have no fee.");

    const price = 2500;
    const charged = calculateBookingFeeCents(price);
    const amounts = (title: string) => {
      const column = within(fee).getByRole("heading", { name: title }).parentElement;
      if (!column) throw new Error("no example");
      return within(column).getAllByRole("definition").map((dd) => dd.textContent);
    };
    expect(amounts("Your buyer covers the fee")).toEqual([formatAud(price + charged), formatAud(price)]);
    expect(amounts("You cover the fee")).toEqual([formatAud(price), formatAud(price - charged)]);
  });

  it("marks Pro and Enterprise as not available, with an email to support as their only action", () => {
    render(<PricingRoute />);
    expect(within(plan("Pro")).getByText("Coming soon")).toBeInTheDocument();
    expect(plan("Pro")).toHaveTextContent("Planned price. Prices may change before launch.");
    expect(within(plan("Enterprise")).getByText("Not available yet")).toBeInTheDocument();
    // Said once, by each plan's badge.
    expect(document.body).not.toHaveTextContent(/can’t buy/);
    expect(screen.getAllByText(/coming soon|not available/i)).toHaveLength(2);
    for (const [name, action] of [
      ["Pro", "Tell me when it’s ready"],
      ["Enterprise", "Talk to us"],
    ] as const) {
      const links = within(plan(name)).getAllByRole("link");
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAccessibleName(action);
      expect(links[0].getAttribute("href")).toMatch(new RegExp(`^mailto:${SUPPORT_EMAIL}\\?subject=`));
    }
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sends Free to the host start flow", () => {
    render(<PricingRoute />);
    expect(within(plan("Free")).getByRole("link", { name: "Start hosting" })).toHaveAttribute("href", "/organisers/apply");
  });

  it("lists everything in Free once, in its groups, and not in the comparison", () => {
    render(<PricingRoute />);
    const free = plan("Everything in Free");
    const table = screen.getByRole("table", { name: "Compare plans" });
    expect(within(free).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(FREE_GROUPS.map((g) => g.title));
    // Said once on the page: the other plans have all of it too.
    expect(within(free).getByText("Included in every plan.")).toBeInTheDocument();
    const features = FREE_GROUPS.flatMap((g) => g.features);
    expect(within(free).getAllByRole("listitem").map((li) => li.textContent)).toEqual(features);
    for (const feature of features) expect(within(table).queryByText(feature)).toBeNull();
  });

  it("the comparison has only what differs, and never shows a Pro or Enterprise feature as available now", () => {
    render(<PricingRoute />);
    const table = screen.getByRole("table", { name: "Compare plans" });
    expect(within(table).getAllByRole("columnheader").slice(1).map((th) => th.textContent)).toEqual([
      "Free",
      "Pro",
      "Enterprise",
    ]);
    const cells = (name: string) =>
      within(within(table).getByRole("row", { name: new RegExp(`^${name}`) }))
        .getAllByRole("cell")
        .map((td) => within(td).queryByText(/planned|available|included|ask us/i)?.textContent);
    // Pro's price can't be read as on sale.
    const price = within(within(table).getByRole("row", { name: /^Price a month/ })).getAllByRole("cell");
    expect(price.map((td) => td.textContent)).toEqual(["A$0", `${formatAud(PRO_PRICE_CENTS)} Planned`, "Ask us"]);
    expect(cells("Returning buyers")).toEqual(["Not included", "Planned", "Ask us"]);
    expect(cells("Team logins with roles")).toEqual(["Not included", "Not included", "Planned"]);
    for (const row of within(table).getAllByRole("row").slice(1)) {
      const texts = within(row).queryAllByRole("cell").map((td) => td.textContent);
      if (texts.length > 0) expect(new Set(texts).size, row.textContent ?? "").toBeGreaterThan(1);
    }
    for (const row of within(table).getAllByRole("row")) {
      for (const later of within(row).queryAllByRole("cell").slice(1)) {
        expect(later).not.toHaveTextContent(/available/i);
      }
    }
  });

  it("has its own title, canonical URL and the real fee in its description", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await generateMetadata(
      { params: Promise.resolve({}), searchParams: Promise.resolve({}) },
      Promise.resolve({}) as Parameters<typeof generateMetadata>[1],
    );
    expect(metadata.title).toBe("Pricing for hosts — Sheltüh");
    expect(metadata.alternates).toEqual({ canonical: "https://sheltuh.test/pricing" });
    expect(metadata.description).toContain(describeBookingFeeShort());
  });
});
