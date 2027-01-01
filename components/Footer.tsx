import Link from "next/link";
import BrandU from "@/components/brand/BrandU";
import Wordmark from "@/components/brand/Wordmark";
import InstallPrompt from "@/components/pwa/InstallPrompt";
import ThemeSwitch from "@/components/theme/ThemeSwitch";
import FooterContactIcon from "@/components/footer/FooterContactIcon";
import { FOOTER_LABEL_CLASS } from "@/components/footer/footer-styles";
import { FOOTER_MARKETING_LABEL } from "@/components/marketing/marketing-content";
import OrganisersLink from "@/components/nav/OrganisersLink";
import { ORGANISERS_HREF } from "@/lib/organiser-nav";
import { SHELTUH_SOCIALS, SUPPORT_EMAIL } from "@/lib/contact";
import { MARKETING_HREF, marketingPageEnabled } from "@/lib/marketing-flag";
import { PRICING_HREF } from "@/lib/plans";

interface FooterLink {
  href: string;
  label: string;
}

/**
 * The proposal's link columns, in its order and words. Fan support first: help, refunds and a person. Explore gains
 * Marketing after Pricing while the marketing page is on (NEXT_PUBLIC_MARKETING_PAGE, lib/marketing-flag.ts).
 */
function footerGroups(): { heading: string; links: FooterLink[] }[] {
  return [
    {
      heading: "Fan support",
      links: [
        { href: "/help", label: "Help & FAQs" },
        { href: "/refunds", label: "Request a refund" },
        { href: `mailto:${SUPPORT_EMAIL}`, label: "Contact support" },
      ],
    },
    {
      heading: "Explore",
      links: [
        { href: "/events", label: "All events" },
        { href: "/map", label: "Nearby" },
        // An approved organiser's goes to their dashboard, as the header's (OrganisersLink).
        { href: ORGANISERS_HREF, label: "For organisers" },
        { href: PRICING_HREF, label: "Pricing" },
        ...(marketingPageEnabled() ? [{ href: MARKETING_HREF, label: FOOTER_MARKETING_LABEL }] : []),
      ],
    },
    {
      heading: "Our company",
      links: [
        { href: "/about", label: "About Sheltüh" },
        // Not in Latte's frames, which have no legal row, but always reachable from every page (Privacy Act, ACL):
        // under Our company, as its links.
        { href: "/privacy", label: "Privacy Policy" },
        { href: "/terms", label: "Terms of Use" },
        { href: "/purchase-terms", label: "Purchase Terms" },
      ],
    },
  ];
}

/** Body/S as the 1201 frames set it (Instrument Sans Regular 14/1.3, -0.75%), rows 8 apart; 3px of padding each
 * way, cancelled by the margin, makes each link a 24px-tall target (WCAG 2.5.8) without moving the rows. */
const linkClass =
  "-my-[3px] block py-[3px] font-sans text-sm leading-[1.3] font-normal tracking-[-0.0075em] underline-offset-4 hover:underline";

/**
 * No prefetching (L8): the footer is on every page, so each of its links was fetched ahead on every page view
 * (twice where the header links the same page), for links seldom followed. A click loads the page as usual.
 */
function GroupLink({ link }: { link: FooterLink }) {
  if (link.href === ORGANISERS_HREF) {
    return (
      <OrganisersLink className={linkClass} prefetch={false}>
        {link.label}
      </OrganisersLink>
    );
  }
  return link.href.startsWith("mailto:") ? (
    <a href={link.href} className={linkClass}>
      {link.label}
    </a>
  ) : (
    <Link href={link.href} className={linkClass} prefetch={false}>
      {link.label}
    </Link>
  );
}

/** A 44px tile (brand-supplement.md §1.4) with a 26px icon (the frames' 28px icon frame), 8 apart (Latte: light grey on black; hover, an orange icon on a dark tile). */
const contactClass =
  "flex size-11 items-center justify-center rounded-control text-footer-icon hover:bg-surface hover:text-signal";

/**
 * The site footer, one component on every page, as Latte's FINAL 1201 "Site footer" (769:12532) and "Site footer ·
 * Mobile" (769:12591) draw it: an ink section (data-surface="ink" re-skins everything inside it), black in both
 * themes, 48 above and below. The brand block (gap 8): the orange wordmark, 151 × 34 in a 44 box at every width
 * (decorative); the campaign line "Where is ÜR Sheltüh?" (Label/Nav 18 Medium, heard as "Where is your Sheltuh?");
 * the quiet install action where the browser offers one; and the Light / Dark switch (footer only). Below 1024px
 * (16 each side), 24 below it, Fan support, Explore and Our company side by side, spread across the width (long
 * labels wrap at 320px), then, 24 below, Contact Sheltüh. From 1024px (64 each side from 1280px), one row: the brand
 * block takes the free width and the four columns sit at the right, each as wide as its words, 64 apart. Column
 * labels are Mono/S grey-400 (--footer-label); links Body/S (14/1.3) 8 apart. Contact Sheltüh: LinkedIn, Instagram (lib/contact.ts,
 * opening in a new tab) and email, each a line icon (26px in the 28px frame) in a 44px tile, named for screen readers. The frames have
 * no legal row; the legal links (Privacy Act, ACL) are Our company's last links. Then, 48 below at every width, the
 * "© {year} Sheltüh" line on its own, quietly in the column labels' Mono/S grey (the owner's call: not in the 1201
 * frames, and no legal row with it, no rule above it). The year is the render's: a statically built page shows its
 * build year until the next build. `data-page-end`: the page's last block, which gains bottom room while the map's
 * phone sheet is open (globals.css), so nothing ends up under it. In Dark the ink footer meets a black page, so it
 * gains a 1px white rule.
 */
export default function Footer() {
  return (
    <footer data-surface="ink" data-page-end="" className="dark:border-t dark:border-foreground">
      {/* Latte's frames: 48 above and below; 16 each side on phones and tablets, 64 at 1440 (32 between 1024 and
          1280, where 64 would crowd the row). 1440 wide at most, so the content is 1312, as page-container's.
          The bottom padding also clears the home indicator in an installed iPhone app (0 elsewhere). */}
      <div className="mx-auto max-w-360 px-4 pt-12 pb-[calc(3rem+env(safe-area-inset-bottom))] lg:px-8 xl:px-16">
        <div className="flex flex-col gap-6 lg:flex-row lg:gap-16">
          <div className="flex flex-col items-start gap-2 lg:min-w-0 lg:flex-1">
            {/* Latte's 151 × 44 logo box draws the mark 151 × 34, 2 from its top. */}
            <Wordmark className="mt-0.5 mb-2 block h-8.5 w-auto text-signal" />
            <p data-campaign-line="" className="label-header">
              <BrandU spoken="Where is your Sheltuh?">Where is ÜR Sheltüh?</BrandU>
            </p>
            {/* A quiet secondary action under the campaign line, only where the browser can install the app. */}
            <InstallPrompt />
            <ThemeSwitch />
          </div>
          {/* Below lg: one row, the three groups spread across it (each shrinks and wraps its labels rather
              than overflow). From lg the row dissolves into the footer's row, each group as wide as its words. */}
          <div className="flex justify-between gap-x-3 lg:contents">
            {footerGroups().map((group) => (
              <nav key={group.heading} aria-label={group.heading} className="flex min-w-0 flex-col gap-2 lg:shrink-0 lg:whitespace-nowrap">
                <p className={FOOTER_LABEL_CLASS}>{group.heading}</p>
                <ul className="flex flex-col gap-2">
                  {group.links.map((link) => (
                    <li key={link.href}>
                      <GroupLink link={link} />
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          {/* Its socials only: no envelope beside them, as Fan support's "Contact support" is the same email (minimalism
              audit, fan #48). */}
          <nav aria-label="Contact Sheltüh" className="flex flex-col gap-4 lg:shrink-0">
            <p className={`${FOOTER_LABEL_CLASS} whitespace-nowrap`}>Contact Sheltüh</p>
            <ul className="flex gap-2">
              {SHELTUH_SOCIALS.map((social) => (
                <li key={social.network}>
                  <a
                    href={social.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Sheltuh on ${social.name} (opens in a new tab)`}
                    className={contactClass}
                  >
                    <FooterContactIcon kind={social.network} />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <p data-copyright="" className={`mt-12 flex min-h-6 items-center ${FOOTER_LABEL_CLASS}`}>
          © {new Date().getFullYear()} Sheltüh
        </p>
      </div>
    </footer>
  );
}
