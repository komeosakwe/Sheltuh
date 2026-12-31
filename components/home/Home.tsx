import CommunitySection from "./CommunitySection";
import CreatorsCard from "./CreatorsCard";
import HomeEventSections from "./HomeEventSections";
import { HomeEventsProvider } from "./HomeEventsProvider";
import HomeSearchSuggestions from "./HomeSearchSuggestions";
import InkBand from "./InkBand";
import type { HomeInitial } from "@/lib/home-events";

/** The space above the home's last two sections (40 / 32 / 24, as the event sections: HomeEventSections.tsx's SECTION). */
const SECTION_GAP = "mt-6 md:mt-8 lg:mt-10";

/**
 * The home page (the proposal, redesign PR 3; Latte's final 1203 frames for the first screen), top to bottom: the
 * full-bleed banner (the slogan, the page's h1, over the featured carousel; the search is in the site header, which
 * suggests the home's loaded events: HomeSearchSuggestions), the category chips, This weekend,
 * From organisers you follow (members who follow someone), All events with its filters, Find
 * your people (the compact "See who's going." band), and Bring your event to life, then the
 * footer. Everything but the banner sits in the page column (up to 1440px of content: four 304px cards at 1440).
 * One tree, one outline; every section is visible from the start, nothing waits for a scroll.
 * The rails, the marquee, What else? and Recently on are gone (the audit), and so are the
 * proposal's invented community counts and Follow.
 *
 * `initial`: live mode's events as the server read them (app/page.tsx), so the first screen is in the page's HTML.
 */
export default function Home({ initial }: { initial?: HomeInitial | null }) {
  return (
    <HomeEventsProvider initial={initial}>
      <HomeSearchSuggestions />
      <HomeEventSections />
      {/* An ink band, at the break between the events and the rest (docs/design/motion.md, "Bands"). */}
      <InkBand className={SECTION_GAP} />
      <div className="page-container pb-16 md:pb-24">
        <CommunitySection className={SECTION_GAP} />
        <CreatorsCard className={SECTION_GAP} />
      </div>
    </HomeEventsProvider>
  );
}
