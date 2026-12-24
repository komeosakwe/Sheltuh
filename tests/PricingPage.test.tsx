// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

    const row = screen.getByRole("row", { name: /^Fee per paid ticket/ });
    expect(within(row).getAllByRole("cell")).toHaveLength(1);
    expect(row).toHaveTextContent(describeBookingFeeShort());
    expect(row).toHaveTextContent("Same on every plan");
  });

  it("marks Pro and Enterprise as not available, with an email to support as their only action", () => {
    render(<PricingRoute />);
    expect(within(plan("Pro")).getByText("Coming soon")).toBeInTheDocument();
    expect(plan("Pro")).toHaveTextContent("You can’t buy or use Pro yet.");
    expect(plan("Pro")).toHaveTextContent("Prices may change before launch.");
    expect(within(plan("Enterprise")).getByText("Not available yet")).toBeInTheDocument();
    expect(plan("Enterprise")).toHaveTextContent("You can’t buy or use Enterprise yet");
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

  it("the comparison never shows a Pro or Enterprise feature as available now", () => {
    render(<PricingRoute />);
    const table = screen.getByRole("table", { name: "Compare plans" });
    expect(within(table).getAllByRole("columnheader").slice(1).map((th) => th.textContent)).toEqual([
      "Free Now",
      "Pro Soon",
      "Enterprise Not yet",
    ]);
    const cells = (name: string) =>
      within(within(table).getByRole("row", { name: new RegExp(`^${name}`) }))
        .getAllByRole("cell")
        .map((td) => within(td).queryByText(/available|included|ask us/i)?.textContent);
    expect(cells("Door scanner on your phone")).toEqual([
      "Available now",
      "Planned, not available yet",
      "Planned, not available yet",
    ]);
    expect(cells("Promo codes")).toEqual([
      "Available now",
      "Planned, not available yet",
      "Planned, not available yet",
    ]);
    expect(cells("Returning buyers")).toEqual(["Not included", "Planned, not available yet", "Ask us"]);
    expect(cells("Team logins with roles")).toEqual(["Not included", "Not included", "Planned, not available yet"]);
    for (const row of within(table).getAllByRole("row")) {
      for (const later of within(row).queryAllByRole("cell").slice(1)) {
        expect(later).not.toHaveTextContent("Available now");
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
