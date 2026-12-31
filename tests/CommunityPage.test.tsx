// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityPage from "@/components/community/CommunityPage";
import { COMMUNITY_COLLAGE, COMMUNITY_LEDE, LOCAL_DISCOVERY, SCENES_PHOTO } from "@/components/community/community-content";
import { cityScenes } from "@/lib/community";
import { getUpcomingEvents } from "@/lib/data";
import { bySoonest } from "@/lib/home-sections";
import { FakeAuthProvider, fakeAuthValue } from "./test-utils/fakeAuth";

/** /community in demo mode (no API: the sample events). Live mode: tests/CommunityPageLive.test.tsx. */

// Wed 21 Oct 2026, 12:00 AEDT.
const NOW = new Date("2026-10-21T01:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

async function renderPage(status: "signed-out" | "signed-in" = "signed-out") {
  const utils = render(
    <FakeAuthProvider value={fakeAuthValue(status === "signed-out" ? { status, email: undefined } : {})}>
      <CommunityPage />
    </FakeAuthProvider>,
  );
  await settle();
  return utils;
}

describe("/community (demo)", () => {
  it("makes no API request at all: the sample events only", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      await renderPage();
      expect(screen.getByRole("list", { name: LOCAL_DISCOVERY.title })).toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads as one outline: the h1 FIND YOÜR PEOPLE. (read 'Find your people.'), then the real sections only", async () => {
    await renderPage();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveAccessibleName("Find your people.");
    expect(h1.querySelector("[aria-hidden='true']")?.textContent).toBe("Find yoür people.");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Local discovery",
      "Your visibility, your choice",
      "Scenes by city",
      "See who’s going.",
    ]);
    // Concept-only parts wait for Batch 3: no Word of mouth, Follow scenes, member counts or "you know".
    expect(document.body).not.toHaveTextContent(/Word of mouth|Follow scenes|members|you know|saved this/i);
  });

  // Round 2 §1.3–1.4: section titles at heading-section-l (32/40, 24/32 on phones), and 64 / 48 / 40
  // between sections.
  it("sets its section titles at the section size and spaces its sections 64 / 48 / 40", async () => {
    const { container } = await renderPage();
    for (const name of ["Local discovery", "Your visibility, your choice", "See who’s going."]) {
      const h2 = screen.getByRole("heading", { level: 2, name });
      expect(h2, name).toHaveClass("heading-section-l");
      expect(h2.className, name).not.toMatch(/heading-h1|text-5xl/);
    }
    const panels = container.querySelector("#community-local")?.closest("section")?.parentElement;
    expect(panels).toHaveClass("mt-10", "md:mt-12", "lg:mt-16");
    expect(container.querySelector("[aria-labelledby='community-join']")).toHaveClass("mt-10", "md:mt-12", "lg:mt-16");
  });

  // Round 2 §1.5: a cream hover can't be seen on the cream panel, so its cards are the outlined white variant.
  it("Local discovery's cards are the outlined cream-surface variant, 272px wide", async () => {
    await renderPage();
    const list = screen.getByRole("list", { name: LOCAL_DISCOVERY.title });
    const cards = list.querySelectorAll("[data-event-card]");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      expect(card).toHaveAttribute("data-card-surface", "cream");
      expect(card.closest("li")).toHaveClass("w-68");
    }
  });

  it("the hero: the proposal's lede, Explore scenes (a plain in-page link to Scenes by city) and Join free, over two rows of licensed photos, each once", async () => {
    const { container } = await renderPage();
    expect(screen.getByText(COMMUNITY_LEDE)).toBeInTheDocument();
    expect(COMMUNITY_LEDE).toBe("The people and creative scenes behind the events — across music, art, fashion and culture.");
    const explore = screen.getByRole("link", { name: "Explore scenes" });
    expect(explore).toHaveAttribute("href", "#scenes-by-city");
    expect(explore).toHaveClass("btn-signal");
    // A plain anchor, not a client-side navigation: the browser moves focus to the section.
    expect(explore.tagName).toBe("A");
    expect(screen.getByRole("link", { name: "Join free" })).toHaveAttribute("href", "/signup");
    expect(container.querySelector("#scenes-by-city")).toHaveAttribute("tabindex", "-1");
    const collage = container.querySelector("[data-community-collage]");
    expect(collage).toHaveAttribute("aria-hidden", "true");
    const srcs = Array.from(collage?.querySelectorAll("img") ?? []).map((img) => decodeURIComponent(img.getAttribute("src") ?? ""));
    expect(srcs.length).toBeGreaterThan(8);
    // Each photo once (the audit flagged repeats), in two rows.
    expect(new Set(srcs).size).toBe(srcs.length);
    expect(collage?.children).toHaveLength(2);
    // Only the licensed photos (public/events, public/home/people) and the owner's own (public/brand/owner-collage-*),
    // never the proposal's.
    for (const src of srcs) expect(src).toMatch(/\/(events\/[a-z-]+\.(jpg|webp)|home\/people\/person-\d\.webp|brand\/owner-collage-[a-z-]+\.webp)/);
    // All four of the owner's event photos, once each (public/events/README.md, "Brand photos").
    expect(srcs.filter((src) => src.includes("/brand/owner-collage-"))).toHaveLength(4);
    for (const img of collage?.querySelectorAll("img") ?? []) expect(img).toHaveAttribute("alt", "");
    // Round 2: never grey boxes while they load. Each loads at once (all above the fold), on a
    // blurred placeholder of its own (a tiny data URL), and none uses the deprecated priority's preload.
    const imgs = Array.from(collage?.querySelectorAll("img") ?? []);
    for (const img of imgs) {
      expect(img).toHaveAttribute("loading", "eager");
      expect(img.getAttribute("style") ?? "").toMatch(/background-image:.*data:image\/webp;base64,/);
    }
    expect(imgs.filter((img) => img.getAttribute("fetchpriority") === "high")).toHaveLength(3);
    expect(document.head.querySelector("link[rel='preload'][as='image']")).toBeNull();
    for (const photo of COMMUNITY_COLLAGE.flat()) expect(photo.blurDataURL).toMatch(/^data:image\/webp;base64,[A-Za-z0-9+/=]{20,200}$/);
  });

  it("Local discovery: no line under its title, the soonest upcoming events as the one EventCard, and See events on Nearby", async () => {
    await renderPage();
    const section = screen.getByRole("region", { name: LOCAL_DISCOVERY.title });
    // Minimalism audit, fan #29: the line only said what the link says.
    expect(section).not.toHaveTextContent("Find scenes near you");
    const upcoming = await getUpcomingEvents(NOW);
    const titles = within(within(section).getByRole("list", { name: LOCAL_DISCOVERY.title })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    // The soonest six, in order (no remembered place, so no state goes first).
    expect(titles).toEqual([...upcoming].sort(bySoonest).slice(0, 6).map((e) => e.title));
    expect(titles).toHaveLength(Math.min(6, upcoming.length));
    expect(within(section).getByRole("link", { name: "See events on Nearby" })).toHaveAttribute("href", "/map");
  });

  it("Your visibility, your choice (owner's newer card): its line, two points, no box in the box, and How Who's going works (text only: no toggle, no count)", async () => {
    await renderPage();
    const section = screen.getByRole("region", { name: "Your visibility, your choice" });
    expect(within(section).getByText("Who’s going is opt-in for each event.")).toBeInTheDocument();
    expect(within(section).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Browse without joining the list",
      "Message eligible attendees when available",
    ]);
    expect(section.querySelector("[data-who-points]")).not.toHaveClass("bg-card");
    expect(within(section).getByRole("link", { name: "How Who’s going works" })).toHaveAttribute("href", "/privacy#whos-going");
    expect(within(section).queryByRole("switch")).toBeNull();
    expect(within(section).queryByRole("checkbox")).toBeNull();
    expect(section).not.toHaveTextContent(/going ·|\d+ going/);
  });

  it("Scenes by city: each city links to Nearby around it (never changing the saved place), named for it, with its real categories and count", async () => {
    localStorage.setItem("sheltuh:near:v1", JSON.stringify({ suburb: "Fitzroy", state: "VIC" }));
    await renderPage();
    const section = screen.getByRole("region", { name: "Scenes by city" });
    // The owner's crowd photo leads it, decorative.
    const lead = section.querySelector("[aria-hidden='true'] img");
    expect(decodeURIComponent(lead?.getAttribute("src") ?? "")).toContain(SCENES_PHOTO.src);
    expect(SCENES_PHOTO.src).toBe("/brand/owner-crowd-circle-scenes.webp");
    expect(lead).toHaveAttribute("alt", "");
    const links = within(section).getAllByRole("link");
    const { scenes: all, allPlaced } = cityScenes(await getUpcomingEvents(NOW), (e) => e.coordinates ?? null);
    expect(allPlaced).toBe(true);
    // Every event counted: a city with none upcoming is left out (minimalism audit, fan #31).
    const scenes = all.filter((scene) => scene.events.length > 0);
    expect(scenes.length).toBeLessThan(all.length);
    expect(links.map((a) => a.getAttribute("data-city"))).toEqual(
      ["Melbourne", "Sydney", "Brisbane", "Perth", "Adelaide"].filter((_, i) => all[i].events.length > 0),
    );
    for (const link of links) {
      const city = link.getAttribute("data-city") ?? "";
      expect(link).toHaveAttribute("href", `/map?near=${city}`);
      expect(link).toHaveAccessibleName(`Events near ${city} on Nearby`);
    }
    scenes.forEach((scene, i) => {
      expect(links[i]).toHaveTextContent(`${scene.events.length} upcoming`);
      for (const category of scene.categories) expect(links[i]).toHaveTextContent(category);
    });
    expect(scenes[0].events.length).toBeGreaterThan(0);
    // The count line is the link's description.
    expect(links[0]).toHaveAccessibleDescription(/\d+ upcoming/);
    links[1].addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(links[1]);
    expect(JSON.parse(localStorage.getItem("sheltuh:near:v1") ?? "{}")).toEqual({ suburb: "Fitzroy", state: "VIC" });
  });

  it("the join banner: orange, one line that isn't the page's title again, and one button, Join Sheltüh — free", async () => {
    const { container } = await renderPage();
    const banner = joinBanner();
    expect(banner).toHaveAttribute("data-surface", "signal");
    expect(banner.textContent).toBe("See who’s going.Join Sheltüh — free");
    const links = within(banner).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/signup");
    expect(links[0]).toHaveClass("btn-solid");
    expect(banner.querySelector(".btn-signal")).toBeNull();
    // At most one orange band on the page.
    expect(container.querySelectorAll("[data-surface='signal']")).toHaveLength(1);
  });

  it("signed in: no Join free, and the banner's action finds an event", async () => {
    await renderPage("signed-in");
    expect(screen.queryByRole("link", { name: "Join free" })).toBeNull();
    const banner = joinBanner();
    expect(within(banner).getByRole("link", { name: "Find an event" })).toHaveAttribute("href", "/events");
    expect(screen.queryByRole("link", { name: "Join Sheltüh — free" })).toBeNull();
    expect(within(banner).getAllByRole("link")).toHaveLength(1);
  });
});

/** The join banner. */
function joinBanner(): HTMLElement {
  const banner = document.querySelector<HTMLElement>('section[aria-labelledby="community-join"]');
  if (!banner) throw new Error("join banner not rendered");
  return banner;
}
