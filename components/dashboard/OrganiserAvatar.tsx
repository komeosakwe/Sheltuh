import OrganiserLogo from "@/components/organisers/OrganiserLogo";
import { initialsFor } from "@/lib/initials";

const SIZES = {
  /** The sidebar's 48px square tile (radius 8, Latte's FINAL "Org / Sidebar" 807:16303): initials Regular 16/24. */
  tile: { box: "size-12 rounded-control text-base leading-6", shape: "square" },
  /** The rail's 40px circle: initials Medium 12/16. */
  rail: { box: "size-[40px] rounded-full text-xs leading-4 font-medium", shape: "round" },
} as const;

/**
 * The organiser's mark at the top of the sidebar (a square tile) and the rail (a circle): orange with their
 * initials in black (6.18:1), or their logo filling it when they've uploaded one (shown only once approved, when
 * the logo is public). The logo is the site's OrganiserLogo, so a logo that fails to load (a takedown, say; even
 * before hydration) gives the initials back. With no name yet (the record still loading) it's the bare orange.
 * Decorative: the name beside it (or the nav's own name, on the rail) is what's read.
 */
export default function OrganiserAvatar({
  name,
  logoUrl,
  size,
}: {
  name: string;
  logoUrl?: string;
  size: keyof typeof SIZES;
}) {
  const { box, shape } = SIZES[size];
  return (
    <span
      aria-hidden="true"
      data-organiser-mark={size}
      className={`flex shrink-0 items-center justify-center overflow-hidden bg-signal text-signal-foreground ${box}`}
    >
      <OrganiserLogo name={name} url={logoUrl} size="fill" shape={shape} fallback="none" fallbackElement={name ? initialsFor(name) : null} />
    </span>
  );
}
