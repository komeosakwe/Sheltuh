// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ResolvingMetadata } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganisersPage, { generateMetadata } from "@/app/organisers/page";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import type { OrganiserStatus } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { describeBookingFeeShort } from "@/lib/fees";
import { FakeAuthProvider, fakeAuthValue } from "./test-utils/fakeAuth";

/**
 * /organisers, the For organisers page (the search plan's organiser page): the spec's words as corrected against the
 * product, "Create your event" to the application (reported as organiser_cta_click), and the same page for everyone:
 * signed out, signed in, and an approved organiser (nothing sends them on, unlike /organisers/apply).
 */

const routerReplace = vi.fn();
const routerPush = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/organisers",
  useRouter: () => ({ replace: routerReplace, prefetch: vi.fn(), push: routerPush }),
}));

let load: { loading: boolean; organiser: { status: OrganiserStatus } | null; error: string | null } = {
  loading: false,
  organiser: null,
  error: null,
};
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ ...load, refreshing: false, refetch: vi.fn(), authStatus: "signed-in" }),
}));

const reportOrganiserCtaClick = vi.fn();
vi.mock("@/lib/organiser-tracking", () => ({
  reportOrganiserCtaClick: (...args: unknown[]) => reportOrganiserCtaClick(...args),
}));

const HEADING = "The event ticketing platform that brings people together";
const signedOut = () => fakeAuthValue({ status: "signed-out", email: undefined, accessToken: undefined });

beforeEach(() => {
  load = { loading: false, organiser: null, error: null };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  routerReplace.mockClear();
  routerPush.mockClear();
  reportOrganiserCtaClick.mockClear();
  vi.unstubAllEnvs();
});

function renderPage(auth: AuthContextValue = signedOut()) {
  return render(
    <FakeAuthProvider value={auth}>
      <NavAccountProvider>
        <OrganisersPage />
      </NavAccountProvider>
    </FakeAuthProvider>,
  );
}

const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

describe("/organisers metadata", () => {
  it("has the plan's title, its own description and a canonical /organisers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await generateMetadata(
      { params: Promise.resolve({}), searchParams: Promise.resolve({}) },
      Promise.resolve({}) as unknown as ResolvingMetadata,
    );
    expect(metadata.title).toBe("Event Ticketing Platform Australia: Sell Tickets | Sheltüh");
    expect(metadata.description).toBe(
      "Sell tickets online for your next event. Free to list, no fee on free tickets, and ticket holders can show they’re going. Set up your event on Sheltüh.",
    );
    expect(metadata.alternates).toEqual({ canonical: "https://sheltuh.test/organisers" });
    expect(metadata.openGraph).toMatchObject({ url: "https://sheltuh.test/organisers" });
  });
});

describe("/organisers (For organisers)", () => {
  it("signed out: one h1, the intro naming the creative events, and Create your event to the application", () => {
    renderPage();
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent(HEADING);
    expect(h1s[0]).toHaveClass("display-m");
    expect(
      screen.getByText(
        "Sell tickets, check people in and keep your crowd for the next one. Sheltüh is an Australian event ticketing platform for fashion shows, art, live music, pop-ups and markets, and community nights.",
      ),
    ).toBeInTheDocument();
    const hero = screen.getByRole("region", { name: HEADING });
    const cta = within(hero).getByRole("link", { name: "Create your event" });
    expect(cta).toHaveAttribute("href", "/organisers/apply");
    expect(cta).toHaveClass("btn-signal");
    // The hero's photo is decorative, as /organisers/apply's.
    expect(hero.querySelector("img")).toHaveAttribute("alt", "");
    // A second Create your event at the end, and no other way out of the page to the application.
    const ctas = screen.getAllByRole("link", { name: "Create your event" });
    expect(ctas).toHaveLength(2);
    for (const link of ctas) expect(link).toHaveAttribute("href", "/organisers/apply");
  });

  it("has the six sections in the spec's order, with the fee from lib/fees.ts and a link to pricing", () => {
    renderPage();
    const h2s = screen.getAllByRole("heading", { level: 2 }).map(text);
    expect(h2s).toEqual([
      "Sell tickets online",
      "Let your crowd bring their friends",
      "Check people in from your phone",
      "Know what’s working",
      "Keep your crowd for the next one",
      "Simple pricing",
      "Questions",
      "Your event. Your community.",
    ]);
    const pricing = screen.getByRole("heading", { level: 2, name: "Simple pricing" }).closest("li");
    if (!pricing) throw new Error("no pricing card");
    expect(pricing).toHaveTextContent(`Paid tickets are ${describeBookingFeeShort()} each, and you choose who pays it.`);
    expect(pricing).toHaveTextContent("Buyers always see the full price, fees included.");
    expect(within(pricing).getByRole("link", { name: "See pricing" })).toHaveAttribute("href", "/pricing");
  });

  it("answers the six questions, always open, with every claim as the product does it", () => {
    renderPage();
    const faq = screen.getByRole("region", { name: "Questions" });
    const questions = within(faq).getAllByRole("heading", { level: 3 }).map(text);
    expect(questions).toEqual([
      "How much does it cost to sell tickets on Sheltüh?",
      "Who pays the ticket fee?",
      "What kinds of events can I list?",
      "How do I get paid?",
      "How do I get started?",
      "How is Sheltüh different from other ticketing platforms?",
    ]);
    expect(faq).toHaveTextContent(`The fee is ${describeBookingFeeShort()} on each paid ticket, and free tickets have no fee.`);
    expect(faq).toHaveTextContent("Creative events, from fashion shows, art and live music to pop-ups, markets and community nights.");
    expect(faq).toHaveTextContent("paid out through Stripe, once you’ve set up payouts.");
    expect(faq).toHaveTextContent("Your first paid event is checked before it goes on sale.");
    // No answer is hidden behind a control.
    expect(faq.querySelector("details, [hidden], [aria-expanded]")).toBeNull();
  });

  it("says none of the spec's lines the product doesn't do, and has no FAQPage data", () => {
    const { container } = renderPage();
    const main = text(container);
    for (const untrue of [/almost/i, /any size/i, /attendee list/i, /see who’s arrived/i, /workshops|talks|concerts/i, /People can see who’s going/]) {
      expect(main).not.toMatch(untrue);
    }
    expect(container.querySelector('script[type="application/ld+json"]')).toBeNull();
  });

  it("types no fee of its own: the numbers come from lib/fees.ts", () => {
    const dir = path.resolve(import.meta.dirname, "..", "components", "organisers", "landing");
    for (const file of ["landing-content.ts", "OrganisersLanding.tsx"]) {
      const source = readFileSync(path.join(dir, file), "utf8");
      expect(source, file).not.toMatch(/\d+(\.\d+)?\s*%|A\$\s*\d/);
    }
  });

  it("reports which Create your event was pressed (organiser_cta_click), never who", () => {
    renderPage();
    const [hero, end] = screen.getAllByRole("link", { name: "Create your event" });
    fireEvent.click(hero);
    fireEvent.click(end);
    expect(reportOrganiserCtaClick.mock.calls).toEqual([["hero"], ["end"]]);
  });
});

describe("/organisers for someone signed in", () => {
  it("an approved organiser (known by the record or this browser's hint) reads the page: nothing covers it or sends them on", () => {
    localStorage.setItem("sheltuh:organiser-frame", "user-org");
    load = { loading: true, organiser: null, error: null };
    const auth = fakeAuthValue({ userId: "user-org" });
    const { rerender } = renderPage(auth);
    const visible = () => screen.getByRole("heading", { level: 1, name: HEADING });
    expect(visible()).toBeVisible();
    expect(screen.queryByRole("progressbar", { name: "Opening your dashboard" })).toBeNull();
    load = { loading: false, organiser: { status: "approved" }, error: null };
    rerender(
      <FakeAuthProvider value={auth}>
        <NavAccountProvider>
          <OrganisersPage />
        </NavAccountProvider>
      </FakeAuthProvider>,
    );
    expect(visible()).toBeVisible();
    expect(screen.queryByRole("progressbar", { name: "Opening your dashboard" })).toBeNull();
    expect(routerReplace).not.toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
    for (const link of screen.getAllByRole("link", { name: "Create your event" })) {
      expect(link).toHaveAttribute("href", "/organisers/apply");
    }
  });

  it("a member with no application reads the same page", () => {
    renderPage(fakeAuthValue({ userId: "user-member" }));
    expect(screen.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();
    expect(routerReplace).not.toHaveBeenCalled();
  });
});
