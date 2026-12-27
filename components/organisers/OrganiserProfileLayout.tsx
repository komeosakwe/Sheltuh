import type { ReactNode } from "react";
import BackLink from "@/components/ui/BackLink";
import Strap from "@/components/ui/Strap";

/** The type and gaps the profile and its skeleton share, so the one replaces the other without a jump. */
export const PROFILE_FACTS = "body-s flex flex-wrap gap-x-2 text-muted md:body-m";
export const PROFILE_TAGS = "flex flex-wrap gap-2";
export const PROFILE_BIO = "body-s md:body-m";

/**
 * What's around the organiser profile, loading or loaded: the back link, then
 * `children` (an OrganiserProfileLayout). Apart from the layout, so
 * LiveOrganiserProfile keeps the one link (and keyboard focus on it) as the
 * profile replaces its loading state.
 */
export function OrganiserProfileFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <div className="page-container md:py-2">
        <BackLink href="/events" plain>
          All events
        </BackLink>
      </div>
      {children}
    </div>
  );
}

/**
 * The organiser profile's page (docs/design/organiser-profile.md §3), measured
 * off the owner's drawing (Dec 2026), under the back link (OrganiserProfileFrame):
 * the cover from edge to edge; the picture at the left margin over the cover's bottom edge, cut out
 * of it by a ring of the page colour; to its right, below the cover, the strap,
 * name and facts; then the tags, bio, and Follow with Share. `children` are
 * the sections under all that.
 *
 * The name's side needs 10rem: where the picture leaves less (a very narrow
 * screen, or 200% text) it goes under the picture instead, full width.
 *
 * One column, in DOM order, below 1024px; from there the links sit in a column
 * on the right, level with the strap.
 */
export default function OrganiserProfileLayout({
  cover,
  picture,
  name,
  facts,
  tags,
  bio,
  actions,
  links,
  children,
}: {
  cover: ReactNode;
  picture: ReactNode;
  name: ReactNode;
  facts: ReactNode;
  tags?: ReactNode;
  bio?: ReactNode;
  actions: ReactNode;
  links?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      {cover}

      <div className="page-container flex flex-col pb-12 md:pb-16 lg:pb-24">
        <div className="lg:grid lg:grid-cols-12 lg:gap-x-8">
          <header className="flex flex-col lg:col-span-7">
            <div className="flex flex-wrap items-start gap-x-4 gap-y-3 md:gap-x-6 xl:gap-x-8">
              <div
                data-organiser-logo-slot=""
                className="relative z-10 -mt-7 shrink-0 rounded-dot bg-background ring-2 ring-background md:-mt-12 md:ring-4 xl:-mt-16"
              >
                {picture}
              </div>
              {/* An inline-size container: the name's size follows it (host-name). */}
              <div data-organiser-identity="" className="@container min-w-0 grow basis-40 md:pt-3">
                <Strap label="Organiser" rule={false} />
                <div className="mt-1 md:mt-2">{name}</div>
                <div className="md:mt-1">{facts}</div>
              </div>
            </div>
            {tags && <div className="mt-1 md:mt-6">{tags}</div>}
            {bio && <div className="mt-2 md:mt-4">{bio}</div>}
            <div className="mt-4 md:mt-6">{actions}</div>
          </header>

          {links && <div className="mt-8 md:max-w-xl lg:col-span-4 lg:col-start-9 lg:mt-0 lg:max-w-none lg:pt-3">{links}</div>}
        </div>

        {children}
      </div>
    </>
  );
}
