# Sheltüh brand supplement

Status: **approved 15 Dec 2026.** It adds six things the brand guidelines (`brand-guidelines.md`) don't cover: accessibility, neutral and state colours, body letter spacing, product rules, hand-drawn marks and imagery, and the Bootzy licence. Where it conflicts with an older file in `docs/design/`, this file wins; `brand-guidelines.md` still wins over this one.

Every ratio here is WCAG 2.x contrast, computed from relative luminance. A few comments in `app/globals.css` are slightly off (`--muted` on `--surface` is 5.92:1, not 6.03; on cream 6.39, not 6.48; Dark `--muted` on `#1f1f1f` is 6.53, not 6.94). All of them still pass.

## 1. Accessibility

### 1.1 Contrast of the pairs in use

AA body text needs 4.5:1. Large text (24px and up, or 18.66px and up in bold) and non-text marks need 3:1.

| Text on background | Ratio | Body text | Large text only | Not for text |
| --- | --- | --- | --- | --- |
| Black on white | 21.00 | Yes | | |
| Black on cream `#FFFAE7` | 20.08 | Yes | | |
| White or cream on black | 21.00 / 20.08 | Yes | | |
| Black on signal orange | 6.18 | Yes | | |
| Signal orange on black | 6.18 | Yes | | |
| Signal orange on Dark card (grey-900) | 5.42 | Yes, but see the rule below | | |
| Signal orange on white | 3.40 | | Yes | |
| Signal orange on cream | 3.25 | | Yes | |
| Signal orange on grey-100 (`--surface`) | 3.01 | | Only just: avoid | |
| White on signal orange | 3.40 | | Technically, but we never use it | |
| Grey on signal orange | any | | | Never (the `[data-surface="signal"]` rule) |
| `--signal-text` `#d03e00` on white / cream | 4.80 / 4.59 | Yes (barely) | | |
| `--signal-ink` `#a02a00` on white / cream | 7.43 / 7.11 | Yes | | |
| Muted grey today, `#5c5c5c`, on white / cream / `--surface` | 6.69 / 6.39 / 5.92 | Yes | | |
| Proposed muted grey-600 `#5c5a55` on white / cream / grey-100 | 6.89 / 6.59 / 6.10 | Yes | | |
| Dark muted grey-400 `#a3a09a` on black / grey-900 / grey-800 | 8.05 / 7.07 / 6.39 | Yes | | |
| Grey-500 `#7a7771` on white / black | 4.46 / 4.70 | | | Icons and control edges only (non-text, ≥3:1) |
| Disabled grey-400 on white | 2.61 | | | Disabled labels only (WCAG exempt, never the only signal) |

Rules:

- **Small orange text: never on light backgrounds.** Orange text under 24px (18.66px bold) is allowed only on black. The markup is shared by both themes, so a small orange label on a Dark page is still out unless it sits in an ink section that is black in both themes.
- Where small orange-family text truly can't be avoided on light, use `--signal-ink` (`#a02a00`). `--signal-text` passes by 0.09, so don't add new uses of it.
- Today's failures this rule fixes: the ticket email's eyebrow (`lib/server/email-kit.ts` `kitIntro`, `#ff4800` 14px on white, 3.40:1), the home banner's category line (`FeaturedCarousel`, `banner-meta text-signal` 12–14px over the photo shade: it drops to about 3.7:1 where the shade is 80% black over a white area) and the dashboard sidebar's current item (`DashSidebar`, `text-signal` on `bg-surface`, 3.01:1).

### 1.2 Bootzy

The tracking, the size floors and the word and number fallback below are **not adopted (owner, 17 Dec 2026)**: `--display-tracking` stays 0, the ticket's fit formula stays at 0.62, and a host's title is set in Bootzy whatever its length or digits. The guidance is kept for reference.

| Rule | Value |
| --- | --- |
| Minimum size | **28px below 1024px, 40px from 1024px**. *Not adopted: owner, 17 Dec 2026.* |
| Length | **7 words at most**. *Not adopted: owner, 17 Dec 2026.* |
| Letter spacing | **+4% (`0.04em`)** at every size: `--display-tracking: 0.04em` (today `0`). *Not adopted: owner, 17 Dec 2026.* |
| Weight | Regular (400) only, `font-synthesis-weight: none` (as today) |
| Content | **No numbers and no prices.** Digits, `$` and dates go in Instrument Sans or IBM Plex Mono |
| Never in | Body copy, buttons, form labels, navigation, prices, dates, emails (as live text) |

Today's display styles already meet the size floor: `display-m` 40/56, `display-l` 48/72, `display-xl` 56/96, `event-title` 32 then 40 from 1024px. Two places can break the other rules, because they set text the host typed:

- **The event page title** (`event-title`, `EventDetailsView`) and **the ticket title** (`ticket-title`, `FullTicket`, which shrinks to 26px for titles over 48 characters).
- **Rule:** set a host's title in Bootzy only when it has 7 words or fewer, has no digits, and its rendered size is at or above the floor. Otherwise set it in Instrument Sans Bold at the same size and line height, with −1.5% tracking, in the same colour. *Not adopted: owner, 17 Dec 2026.*
- This needs a small check in the components (proposal for the manager, §7). The ticket's fit formula (`ticket-title`, `100cqi / (word × 0.62)`) needs its 0.62 raised to 0.66 for the +4% tracking. *Not adopted: owner, 17 Dec 2026.*

### 1.3 The Ü and screen readers

Screen readers should hear "Sheltuh", not "Shelt-U-umlaut-h".

```tsx
// The logo link: the SVG stays aria-hidden (BrandSvg's default); the link carries the name.
<Link href="/" aria-label="Sheltuh home"><Wordmark className="h-5 w-auto" /></Link>

// A wordmark that stands alone (the QR sign): BrandSvg renders role="img".
<Wordmark label="Sheltuh" />

// Emails: the wordmark image.
<img src="cid:wordmark" width="106" height="24" alt="Sheltuh">

// The Ü in a display line (BrandU, as today): the visible line hidden, the plain line read.
<h1>
  <span aria-hidden="true">WHERE ARE Ü TONIGHT?</span>
  <span class="sr-only">Where are you tonight?</span>
</h1>

// The Ü symbol as a mark beside or inside other content.
<UMark aria-hidden="true" /><span class="sr-only">Sheltuh</span>
// Purely decorative (a repeated graphic): aria-hidden and nothing else.
```

- The spoken line uses the plain word the Ü stands for ("you", "your"), and "Sheltuh" for the name.
- Body copy, page titles and legal text keep "Sheltüh" as written.
- Don't add `lang="de"` around the Ü.
- Today, `HomeLogoLink` says "Sheltüh home" and the three email wordmarks have `alt="Sheltüh"`. Change them to "Sheltuh". `tests/Nav.test.tsx` queries the old name.

### 1.4 Targets and focus

- **Touch targets: at least 44 × 44px** below 1024px, and anywhere `pointer: coarse`.
- From 1024px with a fine pointer, 40px is allowed for S buttons, header items and menu rows. Nothing is ever below 24px (WCAG 2.5.8).
- Below 44px today: the footer's icon buttons (`size-10`), fields from 640px (`sm:min-h-10`) and `.btn-sm`. §4.2 and §4.3 fix them.
- **The focus ring is 2px solid `--foreground` with a 3px offset (as today).** It's black in Light and white in Dark and ink sections, and black inside orange sections (6.18:1). **It's never orange.** On photos, use the two-tone ring (white with a black offset, `photoMarkClass`). Fields use offset 0.

## 2. Neutral and state colours

### 2.1 Warm grey scale

There are nine steps, 100–900, with a slight red-yellow lean (R ≥ G ≥ B) so they sit beside cream. There's no grey-50: cream `#FFFAE7` and white are the lightest steps. Add the greys as constants in `:root` (`--grey-100` … `--grey-900`) and as `--color-grey-*` in `@theme inline`. The `grey` spelling avoids a clash with Tailwind's built-in `gray`. Semantic tokens keep literal hex values, because `tests/brand-tokens.test.ts` parses them.

| Step | Hex | On white | On cream | On black | Uses | Existing token |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | `#F2F1EE` | 1.13 | 1.08 | 18.59 | Light surface: skeletons, placeholders, disabled fills, list hover | `--surface` (same) |
| 200 | `#E5E3DE` | 1.28 | 1.23 | 16.37 | Light 1px dividers (never a control edge) | `--surface-border` (same); `--footer-icon` `#d9d6cf` |
| 300 | `#CDCAC3` | 1.64 | 1.56 | 12.83 | Soft hairlines; quiet text on black | `--soft-line` `#cdc6c0`, `--footer-quiet` `#bfbfbf` |
| 400 | `#A3A09A` | 2.61 | 2.49 | 8.05 | Light: disabled labels. Dark: muted text | `--disabled` (Light), `--muted` (Dark), `--footer-label` `#999999` |
| 500 | `#7A7771` | 4.46 | 4.27 | 4.70 | Icons and non-text control edges in both themes (≥3:1 on every surface). Not for text | New |
| 600 | `#5C5A55` | 6.89 | 6.59 | 3.05 | Light: muted text, helper text, placeholders. Dark: disabled labels | `--muted` (Light) `#5c5c5c`, `--disabled` (Dark), `--footer-line` `#595959` |
| 700 | `#353330` | 12.59 | 12.04 | 1.67 | Dark 1px dividers | `--surface-border` (Dark) `#333333` |
| 800 | `#1F1E1C` | 16.66 | 15.93 | 1.26 | Dark surface and hover | `--surface` (Dark) `#1f1f1f`, `--hover` (Dark) `#1a1a1a` |
| 900 | `#141413` | 18.43 | 17.63 | 1.14 | Dark cards, fields and sheets | `--card` (Dark) `#141414` |

Muted text passes 4.5:1 on white (6.89) and cream (6.59), and still passes on grey-100 (6.10) and grey-200 (5.37). Brand black `#000000` stays the darkest step and is not a grey.

**By role, in both themes**

| Role | Light | Dark |
| --- | --- | --- |
| Page | White | Black |
| Card, field, sheet | White | Grey-900 |
| Surface, hover row | Grey-100 | Grey-800 |
| Divider | Grey-200 | Grey-700 |
| Muted text | Grey-600 | Grey-400 |
| Disabled text | Grey-400 | Grey-600 |
| Icon, non-text edge | Grey-500 | Grey-500 |

`--menu`, `--sidebar`, `--panel` and the other owner-mockup tints keep their values. Door check-in (`[data-door]`) doesn't change.

### 2.2 Error, success, warning

The error colour moves from today's brick red (`#b3261e`, hue 3°, close to orange's 17°) to a **crimson** (hue 344°), so an error can't be mistaken for the brand's call to action. **Never colour alone.** Every error, success and warning carries a 16px icon and words ("Couldn't save. Try again."), and a field error also sets `aria-invalid` and `aria-describedby`.

| State | Light text | Light tint | Dark text | Dark tint | Token |
| --- | --- | --- | --- | --- | --- |
| Error | `#B0103A` | `#FBE9EC` | `#FF7A90` | `#3A1219` | `--danger` (Light `#b3261e`, Dark `#ff6b5e`); `--danger-tint` new |
| Success | `#1E6A3A` | `#E6F2E8` | `#6FD08C` | `#12291A` | `--success`, `--success-tint` new |
| Warning | `#7A5A00` | `#FFF3C4` | `#F2C94C` | `#2E2508` | `--warning`, `--warning-tint` new |

| Pair | Error | Success | Warning |
| --- | --- | --- | --- |
| Light text on white | 7.04 | 6.61 | 6.38 |
| Light text on cream | 6.74 | 6.32 | 6.10 |
| Light text on grey-100 | 6.24 | 5.85 | 5.65 |
| Light text on its tint | 6.03 | 5.74 | 5.74 |
| Dark text on black | 8.44 | 11.08 | 13.23 |
| Dark text on grey-900 | 7.41 | 9.72 | 11.62 |
| Dark text on grey-800 | 6.69 | 8.79 | 10.50 |
| Dark text on its tint | 6.59 | 8.16 | 9.56 |

- `--danger-foreground` (the label on a filled destructive button) stays white in Light (7.04:1 on `#B0103A`) and black in Dark (8.44:1 on `#FF7A90`).
- Update `--danger` in every scope that sets it: `:root`, `[data-theme="dark"]`, `[data-surface="ink"]`, `[data-surface="paper"]`, `[data-surface="page"]` (both themes) and the header search block.
- `--door-refuse` stays `#b3261e`. The door has its own palette and tests.
- The warning stays yellow-ochre, never amber, so it doesn't read as signal orange. The warning tint is clearly more saturated than cream.

## 3. Body letter spacing

Instrument Sans body text is at **0 today** (`body-m`, `body-s`, `eyebrow`, `meta`, `label-button`, `.btn`), except `label-header`, `nav-button` and `banner-lede`, which are −0.75%. The PDF's "−3 to −4% on body" is replaced by the owner's 0 to −1%. Headings 24px and up keep their current tighter values.

| Size | Styles | Today | Proposed |
| --- | --- | --- | --- |
| 12px | `eyebrow`, `meta`, `mono-s`, `label-tag` | 0 | **0** |
| 14px | `body-s`, `mono-m`, `text-sm` | 0 | **0** |
| 16px | `body-m`, `body-l` (phones), `label-button`, `.btn`, fields, `label-header`, `nav-button`, `banner-lede` | 0, or −0.75% | **−0.5%** (−0.08px), one value for all |
| 18px | `body-l` (768px+), `label-nav`, `banner-lede` (1024px+) | 0, or −0.75% | **−0.75%** |
| 20px | `heading-h4` (768px+), `heading-h3` (phones), `banner-title` | −1%, or −0.75% | **−1%** |
| 22–24px | `heading-section`, `heading-h3`, `heading-dash-section`, `heading-section-l` (phones) | −1%, or −1.5% | Keep |
| 28–32px | `heading-h1` (phones), `heading-h2`, `heading-dash`, `figure-dash` | −1.5% | Keep |
| 40–56px | `heading-xl`, `heading-page`, `label-menu`, `heading-h1` (768px+) | −1% to −1.5% | **−1.5%** (`heading-page` moves from −1%) |
| 28–72px display | `banner-slogan`, `heading-ticket` | −6% | Keep (the guidelines' large display rule) |
| Bootzy, any size | `display-*`, `event-title`, `ticket-title`, `title-lg` | 0 | **+4%**. *Not adopted: owner, 17 Dec 2026.* |

IBM Plex Mono is unchanged: 0 in running text, and the existing +8 to +12% on uppercase labels in the ticket email.

## 4. Product supplement

### 4.1 Spacing

The base is 4px. Use only these steps (Tailwind units in brackets): **4 (1), 8 (2), 12 (3), 16 (4), 20 (5), 24 (6), 32 (8), 40 (10), 48 (12), 64 (16), 80 (20), 96 (24), 128 (32).**

- **Inside a component:** 4–16.
- **Card padding:** 16 on phones and 24 from 768px.
- **Between stacked blocks:** 24–32.
- **Between page sections:** 48 on phones, 64 from 768px and 96 from 1280px.
- **Page margins:** 16, 32 and 64, as `page-container` does today.
- 2px and 6px are allowed only for optical alignment inside small parts (icons, dots, badges). They're never layout gaps.

### 4.2 Buttons

These are the existing `.btn` classes (`app/globals.css`, `components/ui/Button.tsx`).

| Size | Min height | Padding | Use |
| --- | --- | --- | --- |
| S `.btn-sm` | 40px | 4 / 16 | From 1024px with a fine pointer only (§1.4). Below that, use M |
| M (default) | 48px | 8 / 24 | Forms, panels, cards |
| L `.btn-lg` | 56px | 8 / 32 | The hero and sticky buy bars |

- **All buttons:** radius 8 (`--radius-control`), a 1.5px border, Instrument Sans 600 16/24 at −0.5%, sentence case, label and icon 8px apart, 16px icons.

| Variant | Class | Rest | Hover, focus-visible, active | Disabled | Busy (`aria-disabled`) |
| --- | --- | --- | --- | --- | --- |
| Primary (conversion) | `.btn-signal` | Orange fill and edge, black label (6.18) | Black fill, orange edge and label (6.18) | Grey-100 fill and edge, grey-400 label | Grey-100 fill, grey-600 label, focus kept |
| Primary (forms, checkout, dashboard, admin) | `.btn-solid` | Black fill, white label (21) | `#262626` fill (15.1). Dark: white, then `#e0e0e0` | Same | Same |
| Secondary | `.btn-outline` | Transparent, 1.5px foreground edge and label | Foreground fill, background label | Same | Same |
| Ghost | New: `.btn-ghost` | No fill or edge, foreground label | Underline 1px, offset 4px, no fill (as "See all events" links today) | Grey-400 label | Grey-600 label |
| Destructive | `.btn-danger` | Transparent, 1.5px `--danger` edge and label | `--danger` fill, `--danger-foreground` label | Same as all | Same as all |

- There's one `.btn-signal` per view, and never in checkout, forms, dashboards, admin or orange sections (as today).
- The app has two "primary" buttons, signal and solid. **The choice:** signal is the marketing and conversion primary; solid is the primary everywhere signal is banned.
- Focus-visible is the global ring (§1.4) plus the hover look.
- Only the signal button changes on `:active`. Nothing moves.
- A destructive action also says what it does ("Delete event"), and confirms in a dialog.

### 4.3 Inputs

Inputs follow `fieldClass` (`components/ui/Field.tsx`) and the base layer in `globals.css`. A member's own profile
editor (Settings and Profile) uses `flatFieldClass` instead: 44px, a 1px grey-500 border (owner, 27 Dec 2026;
[`account-dashboard.md`](account-dashboard.md), "The profile editor").

| Part | Spec |
| --- | --- |
| Height | **48px below 640px** (16px text, so iOS doesn't zoom). **44px from 640px** (14px text). Today it's 40px from 640px; this changes to 44 |
| Box | `--card` fill, 1.5px `--foreground` border, radius 8, padding 12 sides |
| Label | Above the field, 8px gap, `eyebrow` (Instrument Sans 500, 12/16) in grey-600. Never Bootzy |
| Placeholder | Grey-600, 500. It never replaces the label |
| Focus | The 2px foreground ring at offset 0. The border stays foreground, including in the error state |
| Error | `aria-invalid="true"` turns the border `--danger`. Under the field, 8px gap: a 16px error icon plus the message in 14/20 `--danger`, linked by `aria-describedby`. The label doesn't change colour |
| Helper | 14/20 grey-600, under the field (or under the error) |
| Disabled | Grey-100 fill, grey-200 border, grey-600 text |
| Dark | Grey-900 fill, white border and text, grey-400 helper |

### 4.4 Dark mode rules

1. Dark is the ink palette over the whole page: a black page, grey-900 cards, grey-800 surfaces, grey-700 dividers, white text and grey-400 muted text.
2. **Signal orange never changes,** and text on orange is always black, in both themes.
3. Cream is never a Dark surface. It stays only where it's an object, the same in both themes: the ticket paper (`--ticket-paper`) and the avatar placeholder.
4. Elevation is a 1px border, never a shadow or a lighter tone alone. Ink sections on a Dark page get a 1px white rule.
5. State colours swap to their Dark values (§2.2), and keep their icons.
6. Photos are never dimmed or filtered. Emails, print, the map canvas and the QR stay Light.
7. Logos and marks go white or orange on black, never grey.

### 4.5 Logo sizes and clear space

The PDF sets clear space as the width of the umlaut's two dots. In the wordmark artwork that's **36% of the wordmark's height**. This replaces `brand-direction-one.md` §4's 25%.

| Mark | Minimum on screen | Minimum in email | Clear space (every side) |
| --- | --- | --- | --- |
| Wordmark (uppercase) | 16px tall (71px wide) | 20px tall (88px wide), from a 2× PNG | 36% of its height: 6px at 16px, 8px at 20px, 9px at 24px |
| Two-dot mark | 12px wide | 20px wide, from a 2× PNG | One dot's width (32% of the mark's width) |
| Ü symbol | 16px tall | 24px tall | 50% of its width |

The app already meets these: the nav wordmark is 19px tall, or 22px from 1024px, and the email wordmarks are 106 × 24 and 88 × 20.

## 5. Hand-drawn marks, photos and host images

### 5.1 Hand-drawn marks

The scribbles, underlines, arrows and circles **are to be supplied by the owner** as single-colour SVGs. Until then nothing is drawn, traced or generated in their place.

| Use | Where |
| --- | --- |
| **Yes** | Stickers and print. Empty states (one mark beside the message). Decorative spots in emails (as images with `alt=""`). Campaign and display headlines (an underline or circle around a Bootzy word) |
| **No** | As icons for actions (buttons, links, controls). Over text, or crossing glyphs. Over faces in photos. On functional parts: QR codes, ticket codes, prices, forms, checkout. As the only carrier of meaning |

- **Colour:** signal orange on white, cream or black, and black on orange.
- **Quantity:** one per view.
- **Markup:** marks are decorative: `aria-hidden="true"` (or `alt=""`), and never focusable.
- **Motion:** they're static by default. A one-off draw-on (600ms or less) is allowed, and doesn't run at all under `prefers-reduced-motion`.

### 5.2 Sheltüh's own photos

- **Consent:** get consent from every identifiable person in a photo Sheltüh takes or commissions before using it on the site, in the app, on social or in ads. A signed release or a recorded yes both count; a sign at the door does not count for advertising. Crowd shots where no one can be identified don't need it.
- **Minors (under 18):** don't use a photo of a minor without a parent or guardian's written consent. If you can't tell someone's age, treat them as a minor.
- **Withdrawal:** if someone asks to withdraw, take the photo down from everything we control. Consent records stay with the owner's private records, not in this repo.

### 5.3 Host images (event photos)

| Rule | Detail |
| --- | --- |
| Rights | The host must own the image or have the rights to use it, including any photographer's and the identifiable people's permission |
| No flyers as the hero | No text-heavy flyers or posters (more than a logo or a short line). The event title is set in type beside the image; a flyer duplicates it and can't be read at card size. With no photo, the generated poster (`EventArt`) is used |
| Size | **At least 1600px wide.** JPEG, PNG or WebP |
| Crop safe area | The image is cropped to 4:5 (cards, phone event page) and 16:9 (banners). Keep the subject inside the area both crops share (below) |
| Faces | No faces cut by the crop where avoidable. Hosts set the focal point (`imageFocus`, the event editor's image field), and both crops follow it |
| Takedown | Anyone can ask for an image to come down through support@sheltuh.com.au. Support removes it from public pages while it's checked, and the event falls back to `EventArt` |

**Safe area by source shape** (centred on the focal point):

| Source | Safe area (width × height) |
| --- | --- |
| 3:2 | Middle 53% × middle 84% |
| 16:9 | Middle 45% × full height |
| 1:1 | Middle 80% × middle 56% |
| 4:5 | Full width × middle 45% |

## 6. Bootzy licence

**Status: Not confirmed: owner to supply licence.**

- **What's in the repo:**
  - `app/fonts/bootzy/Bootzy-Regular.woff2` (converted from the owner's OTF)
  - `app/fonts/bootzy/README.md`, which says the licence is held by the owner and not yet in the repo
  - There's no licence file.
- **Open checklist item:** `docs/DEPLOYMENT.md`'s Go-live checklist, "Bootzy font files" (lines 1160–1164 in this branch, not 1085). That item is now partly stale: the WOFF2 is in the repo, but the licence file and the web-embedding check are still open.

The licence must cover:

1. **Web:** a self-hosted web font on sheltuh.com.au and its subdomains (served from our own origin, preloaded on every route).
2. **The installed PWA,** which uses the same files.
3. **The app:** the Expo app on iOS and Android. Embedding the font in an app binary needs an app licence, not just a web one.
4. **Social images:** server-rendered OG and social images (`app/opengraph-image.tsx` and any per-event or story images).
5. **Email:** Bootzy only as text rendered into images. Email clients don't load it as live text and use the fallbacks.
6. **Store graphics:** App Store and Google Play screenshots and feature graphics.
7. **Limits:** any pageview, session or install limits, and what happens when we pass them.

When it arrives:

- Put the licence (`LICENSE.txt` or the vendor's PDF) beside the font.
- Note any limits in the README.
- Tick the DEPLOYMENT.md item.

## 7. Dependencies and proposals for the manager

- **Behaviour change:** the host-title check (§1.2). It decides between Bootzy and Instrument Sans Bold in `EventDetailsView` and `FullTicket`, and touches tests that assert the title's class. *Not adopted: owner, 17 Dec 2026.*
- **Tests to update:**
  - `tests/brand-tokens.test.ts`: `--danger`, `--display-tracking` and the new tokens.
  - `tests/Nav.test.tsx`: the "Sheltuh home" name.
  - The email tests: the `alt` text, and the eyebrow colour.
- **Image pipeline (frontend and backend):**
  - `lib/image.ts` caps the long edge at 1600px, so a 4:5 portrait upload ends up 1280px wide. Meeting "1600px wide" needs the cap applied to width, or raised to 2000px within the 2 MB limit.
  - Nothing enforces a minimum width today. Add a warning or refusal in the editor.
  - A rights checkbox at upload is a new field (backend).
- **Content operations:** the takedown handling and the consent records are processes, not code.
- **Out of scope:**
  - New artwork
  - Changes to door check-in colours
  - Category tag tints
  - Email Dark mode
