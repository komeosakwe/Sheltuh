// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ResolvingMetadata } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarketingRoute, { generateMetadata } from "@/app/marketing/page";
import Footer from "@/components/Footer";
import MarketingPromo from "@/components/dashboard/overview/MarketingPromo";
import CreatorsCard from "@/components/home/CreatorsCard";
import { servicePrice } from "@/components/marketing/MarketingPage";
import {
  BUDGET_RANGES,
  ENQUIRE_NOW,
  ENQUIRY_PREVIEW_TITLE,
  MARKETING_SERVICES,
  MARKETING_STEPS,
} from "@/components/marketing/marketing-content";
import OrganisersLanding from "@/components/organisers/landing/OrganisersLanding";
import PricingPage from "@/components/pricing/PricingPage";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { formatAud } from "@/lib/format";
import { marketingPageEnabled } from "@/lib/marketing-flag";
import { buildSitemap, SITEMAP_STATIC_PATHS, sitemapStaticPaths } from "@/lib/sitemap";

/**
 * The marketing-services preview (/marketing) and its ways in, behind NEXT_PUBLIC_MARKETING_PAGE: "1" shows the page
 * and every link to it; anything else is a 404 and no links. The enquiry form sends nothing.
 */

const NOT_FOUND = new Error("NEXT_NOT_FOUND");
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  notFound: () => {
    throw NOT_FOUND;
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const on = () => vi.stubEnv("NEXT_PUBLIC_MARKETING_PAGE", "1");
const off = (value = "") => vi.stubEnv("NEXT_PUBLIC_MARKETING_PAGE", value);
const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

describe("the flag", () => {
  it("is on only for exactly 1", () => {
    off();
    expect(marketingPageEnabled()).toBe(false);
    off("true");
    expect(marketingPageEnabled()).toBe(false);
    off("0");
    expect(marketingPageEnabled()).toBe(false);
    on();
    expect(marketingPageEnabled()).toBe(true);
  });
});

describe("/marketing", () => {
  it("is a 404 with the flag off", () => {
    off();
    expect(() => render(<MarketingRoute />)).toThrow(NOT_FOUND);
  });

  it("has its own title, description and a canonical /marketing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await generateMetadata(
      { params: Promise.resolve({}), searchParams: Promise.resolve({}) },
      Promise.resolve({}) as unknown as ResolvingMetadata,
    );
    expect(metadata.title).toBe("Event marketing services | Sheltüh");
    expect(metadata.description).toMatch(/Sheltüh team/);
    expect(metadata.alternates).toEqual({ canonical: "https://sheltuh.test/marketing" });
  });

  it("the hero: For organisers, one h1, one line and Enquire now to the form", () => {
    on();
    render(<MarketingRoute />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const hero = screen.getByRole("region", { name: "Marketing for your event" });
    expect(hero).toHaveTextContent("For organisers");
    const cta = within(hero).getByRole("link", { name: ENQUIRE_NOW });
    expect(cta).toHaveAttribute("href", "#enquire");
    expect(cta).toHaveClass("btn-signal");
    expect(document.getElementById("enquire")).toContainElement(screen.getByRole("form", { name: "Marketing enquiry" }));
  });

  it("four services, each with a line, three points and Price on request", () => {
    on();
    render(<MarketingRoute />);
    const services = screen.getByRole("region", { name: "Pick what your event needs" });
    const cards = services.querySelectorAll("[data-marketing-service]");
    expect(cards).toHaveLength(4);
    expect(within(services).getAllByRole("heading", { level: 3 }).map(text)).toEqual([
      "Social ads",
      "Creator and influencer push",
      "Email to Sheltüh members who opted in",
      "Featured spot on Sheltüh",
    ]);
    for (const [i, card] of [...cards].entries()) {
      const service = MARKETING_SERVICES[i];
      expect(card).toHaveTextContent(service.body);
      expect(within(card as HTMLElement).getAllByRole("listitem").map(text)).toEqual([...service.points]);
      expect(card.querySelector("[data-service-price]")).toHaveTextContent("Price on request");
    }
  });

  it("the member email is worded for the Spam Act: only members who opted in, with an unsubscribe", () => {
    on();
    render(<MarketingRoute />);
    const email = screen.getByRole("heading", { level: 3, name: "Email to Sheltüh members who opted in" }).closest("li");
    if (!email) throw new Error("no email card");
    expect(email).toHaveTextContent("sent only to members who’ve chosen to hear from us");
    expect(email).toHaveTextContent("Every email has an unsubscribe link");
  });

  it("a price, once set, is lib/format.ts's money: From A$…", () => {
    expect(servicePrice({ priceFromCents: null })).toBe("Price on request");
    expect(servicePrice({ priceFromCents: 150_000 })).toBe(`From ${formatAud(150_000)}`);
  });

  it("How it works: the three steps, in order", () => {
    on();
    render(<MarketingRoute />);
    const steps = screen.getByRole("region", { name: "From first chat to a full room" });
    expect(within(steps).getAllByRole("heading", { level: 3 }).map(text)).toEqual(MARKETING_STEPS.map((step) => step.title));
    expect(within(steps).getByRole("list").tagName).toBe("OL");
  });
});

describe("/marketing's enquiry form (a preview)", () => {
  function form() {
    on();
    render(<MarketingRoute />);
    return screen.getByRole("form", { name: "Marketing enquiry" });
  }

  it("labels every field, offers the four budget ranges and links the Privacy Policy", () => {
    const f = form();
    for (const label of ["Your name", "Email", "Organisation (optional)", "Event name (optional)", "Event date (optional)", "Budget (optional)", "What would you like help with? (optional)"]) {
      expect(within(f).getByLabelText(label)).toBeInTheDocument();
    }
    expect(within(f).getByLabelText("Event date (optional)")).toHaveAttribute("type", "date");
    const budget = within(f).getByLabelText("Budget (optional)");
    expect(within(budget).getAllByRole("option").map(text)).toEqual([
      "Choose a range",
      "Under A$1,000",
      "A$1,000–5,000",
      "A$5,000–20,000",
      "A$20,000+",
    ]);
    expect(BUDGET_RANGES).toHaveLength(4);
    expect(within(f).getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  });

  it("an empty submit names each missing field, marks it invalid and moves focus to the first", () => {
    const f = form();
    fireEvent.click(within(f).getByRole("button", { name: "Send enquiry" }));
    expect(within(f).getByRole("alert")).toHaveTextContent("Please fix the highlighted fields.");
    const name = within(f).getByLabelText("Your name");
    const email = within(f).getByLabelText("Email");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Enter your name.");
    expect(email).toHaveAccessibleDescription("Enter your email.");
    expect(name).toHaveFocus();
    expect(document.querySelector("[data-enquiry-preview]")).toBeNull();
  });

  it("a bad email is said as such", () => {
    const f = form();
    fireEvent.change(within(f).getByLabelText("Your name"), { target: { value: "Mia" } });
    fireEvent.change(within(f).getByLabelText("Email"), { target: { value: "mia@" } });
    fireEvent.click(within(f).getByRole("button", { name: "Send enquiry" }));
    expect(within(f).getByLabelText("Email")).toHaveAccessibleDescription("Enter a valid email address.");
    expect(within(f).getByLabelText("Email")).toHaveFocus();
  });

  it("a valid submit sends nothing: it says so in a status, with an email to support instead, and keeps what was typed", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const f = form();
    fireEvent.change(within(f).getByLabelText("Your name"), { target: { value: "Mia Tran" } });
    fireEvent.change(within(f).getByLabelText("Email"), { target: { value: "mia@example.com" } });
    fireEvent.change(within(f).getByLabelText("Budget (optional)"), { target: { value: "5k-20k" } });
    fireEvent.click(within(f).getByRole("button", { name: "Send enquiry" }));
    const status = within(f).getByRole("status");
    expect(status).toHaveTextContent(ENQUIRY_PREVIEW_TITLE);
    expect(ENQUIRY_PREVIEW_TITLE).toBe("Preview: enquiries aren’t sent yet");
    expect(within(status).getByRole("link", { name: "Email us instead" }).getAttribute("href")).toMatch(
      new RegExp(`^mailto:${SUPPORT_EMAIL}\\?subject=Marketing%20enquiry&`),
    );
    expect(within(f).queryByRole("alert")).toBeNull();
    expect(within(f).getByLabelText("Your name")).toHaveValue("Mia Tran");
    expect(within(f).getByLabelText("Your name")).not.toHaveAttribute("aria-invalid");
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("the sitemap", () => {
  it("lists /marketing (after /organisers/apply) only with the flag on", () => {
    off();
    expect(sitemapStaticPaths()).toEqual(SITEMAP_STATIC_PATHS);
    expect(buildSitemap("https://sheltuh.test", { events: [], organisers: [] }, [], []).map((e) => e.url)).not.toContain(
      "https://sheltuh.test/marketing",
    );
    on();
    const paths = sitemapStaticPaths();
    expect(paths).toHaveLength(SITEMAP_STATIC_PATHS.length + 1);
    expect(paths[paths.indexOf("/organisers/apply") + 1]).toBe("/marketing");
    expect(buildSitemap("https://sheltuh.test", { events: [], organisers: [] }, [], []).map((e) => e.url)).toContain(
      "https://sheltuh.test/marketing",
    );
  });
});

describe("the home page's For organisers card", () => {
  it("flag off: List your event alone, as before", () => {
    off();
    const { container } = render(<CreatorsCard />);
    expect(screen.getAllByRole("link").map(text)).toEqual(["List your event"]);
    expect(container.querySelector("[data-creators-actions]")).toBeNull();
  });

  it("flag on: List your event, Enquire now to /marketing, then See pricing, in that order and after the photo", () => {
    on();
    const { container } = render(<CreatorsCard />);
    const links = screen.getAllByRole("link");
    expect(links.map(text)).toEqual(["List your event", ENQUIRE_NOW, "See pricing"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/organisers", "/marketing", "/pricing"]);
    expect(links[0]).toHaveClass("btn-outline");
    expect(links[1]).toHaveClass("btn-outline");
    expect(container.querySelector(".btn-signal")).toBeNull();
    const photo = container.querySelector("[aria-hidden='true'] .aspect-\\[2\\/1\\]")?.parentElement;
    if (!photo) throw new Error("no photo");
    expect(photo.compareDocumentPosition(links[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("/organisers", () => {
  it("flag off: no marketing section", () => {
    off();
    render(<OrganisersLanding />);
    expect(screen.queryByRole("region", { name: "Want us to do the marketing?" })).toBeNull();
    expect(screen.queryByRole("link", { name: new RegExp(ENQUIRE_NOW) })).toBeNull();
  });

  it("flag on: Want us to do the marketing? after the cards (Simple pricing last) and before the questions, with Enquire now", () => {
    on();
    render(<OrganisersLanding />);
    const section = screen.getByRole("region", { name: "Want us to do the marketing?" });
    const link = within(section).getByRole("link", { name: ENQUIRE_NOW });
    expect(link).toHaveAttribute("href", "/marketing");
    expect(link).not.toHaveClass("btn-signal");
    const pricing = screen.getByRole("heading", { level: 2, name: "Simple pricing" });
    const questions = screen.getByRole("heading", { level: 2, name: "Questions" });
    expect(pricing.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("/pricing's plan card", () => {
  const switchButtons = () => within(screen.getByRole("group", { name: "Plan" })).getAllByRole("button").map(text);

  it("flag off: Pro and Enterprise, as before", () => {
    off();
    render(<PricingPage />);
    expect(switchButtons()).toEqual(["Pro", "Enterprise"]);
    expect(document.getElementById("plan-marketing")).toBeNull();
  });

  it("flag on: Pro and Managed marketing (Marketing on the switch): Let's talk, the four services, Enquire now to /marketing", () => {
    on();
    render(<PricingPage />);
    expect(switchButtons()).toEqual(["Pro", "Marketing"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Plan" })).getByRole("button", { name: "Marketing" }));
    const panel = screen.getByRole("region", { name: "Managed marketing" });
    expect(within(panel).getByText("Let’s talk")).toBeInTheDocument();
    expect(within(panel).getAllByRole("listitem").map(text)).toEqual([
      "Social ads",
      "Creator and influencer push",
      "Emails to members who opted in",
      "Featured spot on Sheltüh",
    ]);
    const links = within(panel).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName(ENQUIRE_NOW);
    expect(links[0]).toHaveAttribute("href", "/marketing");
    // Pro is untouched.
    fireEvent.click(within(screen.getByRole("group", { name: "Plan" })).getByRole("button", { name: "Pro" }));
    expect(screen.getByRole("region", { name: "Pro" })).toHaveTextContent("Tell me when it’s ready");
  });
});

describe("the footer", () => {
  const explore = () => within(screen.getByRole("navigation", { name: "Explore" })).getAllByRole("link").map(text);

  it("flag off: Explore ends with Pricing", () => {
    off();
    render(<Footer />);
    expect(explore()).toEqual(["All events", "Nearby", "For organisers", "Pricing"]);
  });

  it("flag on: Marketing after Pricing, to /marketing", () => {
    on();
    render(<Footer />);
    expect(explore()).toEqual(["All events", "Nearby", "For organisers", "Pricing", "Marketing"]);
    expect(screen.getByRole("link", { name: "Marketing" })).toHaveAttribute("href", "/marketing");
  });
});

describe("the dashboard's marketing card", () => {
  it("says it, links Enquire now to /marketing, and hides (without storing anything) when closed", () => {
    const onHidden = vi.fn();
    render(<MarketingPromo onHidden={onHidden} />);
    const card = screen.getByRole("region", { name: "Want a bigger crowd?" });
    expect(card).toHaveTextContent("Our team can run your marketing.");
    expect(within(card).getByRole("link", { name: ENQUIRE_NOW })).toHaveAttribute("href", "/marketing");
    fireEvent.click(within(card).getByRole("button", { name: "Hide this suggestion" }));
    expect(screen.queryByRole("region", { name: "Want a bigger crowd?" })).toBeNull();
    expect(onHidden).toHaveBeenCalledOnce();
    expect(localStorage.length).toBe(0);
  });
});
