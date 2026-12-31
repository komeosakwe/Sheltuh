import Link from "next/link";
import type { Ref } from "react";
import ShareButton from "@/components/ShareButton";
import FollowButton from "@/components/organisers/FollowButton";
import OrganiserCover from "@/components/organisers/OrganiserCover";
import OrganiserLinks from "@/components/organisers/OrganiserLinks";
import OrganiserLogo from "@/components/organisers/OrganiserLogo";
import OrganiserName from "@/components/organisers/OrganiserName";
import OrganiserProfileLayout, {
  PROFILE_BIO,
  PROFILE_FACTS,
  PROFILE_TAGS,
} from "@/components/organisers/OrganiserProfileLayout";
import OwnLogoPrompt from "@/components/organisers/OwnLogoPrompt";
import VideoFacade from "@/components/organisers/VideoFacade";
import CategoryTag from "@/components/ui/CategoryTag";
import EventCard from "@/components/ui/EventCard";
import FormattedText from "@/components/ui/FormattedText";
import { HOME_GRID } from "@/components/ui/grids";
import SectionHead from "@/components/ui/SectionHead";
import { organiserTagLabel, tagsForEventCategories } from "@/lib/api/organiser-tags";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { onePerGroup } from "@/lib/event-group";
import { eventZone, formatDayWithYear } from "@/lib/format";
import {
  formatJoined,
  organiserProfilePath,
  PROFILE_PAST_EVENT_LIMIT,
  reportOrganiserHref,
  type OrganiserProfileDetails,
} from "@/lib/organiser-profile";
import { eventPlaceName } from "@/lib/place";
import { siteOrigin } from "@/lib/share-metadata";
import type { SheltuhEvent } from "@/lib/types";

const countFormatter = new Intl.NumberFormat("en-AU");

/** The gap above each section below the header (Round 2 §1.4): 40 / 48 / 64. */
const SECTION_GAP = "mt-10 md:mt-12 lg:mt-16";

/** "1 event", "1,240 followers". */
function count(n: number, one: string, many: string): string {
  return `${countFormatter.format(n)} ${n === 1 ? one : many}`;
}

/**
 * An approved organiser's public profile (docs/design/organiser-profile.md;
 * the header as the owner drew it, Dec 2026): their cover across the top (a
 * brand pattern without one) with their picture over its bottom edge (their
 * initials without one), their name and a line of facts (events, followers
 * once there are 10, when they joined) beside it; then their categories, bio,
 * Follow and Share, and links. Below: `upcoming` (soonest first) as cards (one
 * for an event with several dates; each past date keeps its own row), their
 * featured video, `past` (most recent first) as a list of up to 12, and a link
 * to report them. The events come already in the screens' shape (a live
 * profile's adapted by LiveOrganiserProfile, or the demo's sample events).
 * `headingRef` makes the h1 focusable from script (tabIndex -1), for a caller
 * that moves focus to it.
 */
export default function OrganiserProfileView({
  profile,
  upcoming,
  past,
  headingRef,
  now: nowMs,
}: {
  profile: OrganiserProfileDetails;
  upcoming: readonly SheltuhEvent[];
  past: readonly SheltuhEvent[];
  headingRef?: Ref<HTMLHeadingElement>;
  /**
   * The time to read the events against, in ms since the epoch; absent: now. Only the live page passes it, and only
   * while it takes over the server's HTML, whose clock this was (components/organisers/LiveOrganiserProfile.tsx).
   */
  now?: number;
}) {
  const hasLinks = Boolean(profile.websiteUrl) || Object.values(profile.socialLinks).some(Boolean);
  // The list's chips in list order, then the organiser's own words as they wrote them. A profile from before
  // the chips existed (a cached one) has none: its reviewed categories stand in, as the API's do.
  const chips = [
    ...(profile.profileTags ?? tagsForEventCategories(profile.categories)).map((tag) => ({ key: tag, label: organiserTagLabel(tag) })),
    ...(profile.customTags ?? []).map((word, i) => ({ key: `own-${i}`, label: word })),
  ];
  // "12 events", "1,240 followers", "Joined Mar 2026". The API sends a follower count only from 10 (null below).
  const facts = [
    profile.eventCount ? count(profile.eventCount, "event", "events") : null,
    typeof profile.followerCount === "number" ? count(profile.followerCount, "follower", "followers") : null,
    `Joined ${formatJoined(profile.memberSince)}`,
  ].filter((text) => text !== null);
  const now = nowMs === undefined ? new Date() : new Date(nowMs);
  const upcomingCards = onePerGroup(upcoming, now);

  const { organiserId, displayName, description } = profile;
  const initials = <OrganiserLogo name={displayName} size="profile" fallback="initials" />;

  return (
    <OrganiserProfileLayout
      cover={<OrganiserCover organiserId={organiserId} url={profile.coverUrl} smallUrl={profile.coverSmallUrl} />}
      picture={
        profile.logoUrl ? (
          // Decorative: the h1 names them. If it can't load, their initials stand in. A faint inside edge, so a
          // picture as white as the page still has one.
          <OrganiserLogo
            name={displayName}
            url={profile.logoUrl}
            size="profile"
            shape="square"
            fallback="initials"
            className="relative rounded-dot after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-ink/10 after:ring-inset after:content-['']"
          />
        ) : (
          <OwnLogoPrompt organiserId={organiserId} fallback={initials} />
        )
      }
      name={<OrganiserName name={displayName} headingRef={headingRef} />}
      facts={
        <ul className={PROFILE_FACTS}>
          {facts.map((text, i) => (
            // The dot ends its fact's line rather than starting the next one.
            <li key={text}>
              {text}
              {i < facts.length - 1 && <span aria-hidden="true" className="ml-2">·</span>}
            </li>
          ))}
        </ul>
      }
      tags={
        chips.length > 0 && (
          <ul aria-label="Categories" className={PROFILE_TAGS}>
            {chips.map((chip) => (
              <li key={chip.key} className="flex min-w-0">
                <CategoryTag tone="neutral" wrap>
                  {chip.label}
                </CategoryTag>
              </li>
            ))}
          </ul>
        )
      }
      bio={
        description && (
          <p className={`${PROFILE_BIO} max-w-2xl break-words whitespace-pre-line`}>
            <FormattedText text={description} />
          </p>
        )
      }
      actions={
        <FollowButton
          organiserId={organiserId}
          organiserName={displayName}
          returnTo={organiserProfilePath(organiserId, profile.slug)}
          look="profile"
          beside={
            <ShareButton
              path={organiserProfilePath(organiserId, profile.slug)}
              title={displayName}
              text={`${displayName} on Sheltüh`}
              copyLabel="Link to this profile"
              copiedInLabel
              className="shrink-0"
            />
          }
        />
      }
      links={
        hasLinks && (
          <section aria-labelledby="organiser-links" className="flex flex-col gap-3">
            <h2 id="organiser-links" className="eyebrow text-muted">
              Links
            </h2>
            <OrganiserLinks websiteUrl={profile.websiteUrl} socialLinks={profile.socialLinks} />
          </section>
        )
      }
    >
      <section aria-labelledby="organiser-upcoming" className={SECTION_GAP}>
        <SectionHead id="organiser-upcoming" title="Upcoming events" />
        {upcomingCards.length > 0 ? (
          <ul className={HOME_GRID}>
            {upcomingCards.map((event) => (
              <li key={event.id} className="flex min-w-0">
                <EventCard event={event} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="body-m text-muted">
            No upcoming events right now.{" "}
            <Link href="/events" className="text-foreground underline underline-offset-4 hover:decoration-2">
              Browse all events
            </Link>
          </p>
        )}
      </section>

      {profile.featuredVideo && (
        <section aria-labelledby="organiser-video" className={SECTION_GAP}>
          <SectionHead id="organiser-video" title="Featured video" />
          <div className="max-w-3xl">
            <VideoFacade video={profile.featuredVideo} title={`${profile.displayName}’s featured video`} />
          </div>
        </section>
      )}

      {past.length > 0 && (
        <section aria-labelledby="organiser-past" className={SECTION_GAP}>
          <SectionHead id="organiser-past" title="Past events" />
          <ul className="border-t border-surface-border">
            {past.slice(0, PROFILE_PAST_EVENT_LIMIT).map((event) => (
              <PastEventRow key={event.id} event={event} now={now} />
            ))}
          </ul>
        </section>
      )}

      <p className={`text-sm text-muted ${SECTION_GAP}`}>
        <a
          href={reportOrganiserHref(profile.displayName, profile.organiserId, siteOrigin(), SUPPORT_EMAIL, profile.slug)}
          className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4 hover:decoration-2"
        >
          Report this organiser
        </a>
      </p>
    </OrganiserProfileLayout>
  );
}

/**
 * One past event, like a line of a gallery's exhibition history: date |
 * title | place. The title is the row's one link, stretched over the row,
 * which draws its focus (an inset outline) and the hover and press fills,
 * with the title underlined on hover and focus alike. On phones the date
 * spans two lines beside the title, which sits over the place.
 */
function PastEventRow({ event, now }: { event: SheltuhEvent; now: Date }) {
  const place = eventPlaceName(event);
  return (
    <li className="group/row relative grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-x-4 border-b border-surface-border px-2 py-3 hover:bg-surface has-[a:active]:bg-surface-border has-[a:focus-visible]:bg-surface has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-foreground motion-safe:transition-colors motion-safe:duration-200 md:grid-cols-[8rem_minmax(0,1fr)_16rem] md:gap-x-6 md:px-3 md:py-4 lg:grid-cols-[8rem_minmax(0,1fr)_20rem]">
      <time dateTime={event.startsAt} className="mono-m text-muted max-md:row-span-2">
        {formatDayWithYear(event.startsAt, now, eventZone(event.timeZone))}
      </time>
      {/* data-card-link: the row draws the focus ring, so the link's own is dropped (globals.css). */}
      <Link
        href={`/events/${event.slug}`}
        data-card-link=""
        className="body-m line-clamp-2 font-semibold break-words underline decoration-transparent underline-offset-4 group-hover/row:decoration-current after:absolute after:inset-0 after:content-[''] focus-visible:decoration-current focus-visible:outline-none"
      >
        {event.title}
      </Link>
      <span className="mono-m truncate text-muted max-md:col-start-2">
        {event.venueName.trim() ? `${event.venueName} · ${place}` : place}
      </span>
    </li>
  );
}
