# Sheltüh brand guidelines

This is the owner's official brand identity (the *Sheltüh Brand Identity* PDF, December 2026). It applies to all new design and UI work, and it takes priority over older direction in `docs/design/` wherever the two differ. The PDF itself is kept with the owner's brand asset package and is not committed here.

## Brand

Sheltüh is a creative discovery platform. It connects people to events, experiences and communities across music, art, fashion and culture. The identity should make Sheltüh more than an events platform: a recognisable presence in the creative communities it connects.

- **Personality:** bold, curious, expressive, connected.
- **Objectives:** bold, recognisable and culturally relevant; expressive, playful and community-driven; flexible across digital, physical and social; distinctive enough to exist beyond the platform.
- **Concept, "Structured Expression":** expressive typography, structured layouts and a distinctive graphic language, balancing energy with clarity. Use bold statements, playful questions ("Where are Ü tonight?") and distinctive graphic elements.

## Logos

Always use the supplied artwork. Never retype the wordmark in a font.

| Mark | Use |
| --- | --- |
| **Wordmark** SHELTÜH | The primary identifier. Use it wherever clear brand identification is needed. |
| **Ü symbol** (secondary) | Smaller spaces, or as a graphic signature where the full wordmark isn't needed. |
| **Two dots** (logomark) | The umlaut's two rounded squares, a recurring motif. They stand for the connection between people, places and experiences. |

- **Colours:** black, white or signal orange only. Choose the one with the clearest contrast against its background.
- **Clear space:** keep a gap equal to the width of the two dots around the wordmark on every side, and scale it with the logo.
- **Don't:** stretch, compress or distort; rotate; change proportions or letter spacing; apply other colours, gradients or effects; place on backgrounds that hurt legibility (e.g. orange on lime).

## Colour

| Name | Hex | Role |
| --- | --- | --- |
| Black | `#000000` | Contrast and structure |
| White | `#FFFFFF` | Contrast and structure |
| Cream | `#FFFAE7` | A softer alternative for considered or editorial uses |
| Signal orange | `#FF4800` | The primary expressive colour: energy, visibility, recognition |

The palette is high contrast. Colours can be used alone or together, with the emphasis on legibility.

**Accessibility (our rule, not in the PDF).** Signal orange is about 3.2:1 on cream and 3.4:1 on white, so use it only for fills, marks and large display text, never small text, on light backgrounds. Black on orange (about 6.2:1) and orange on black are fine for text. The app's tokens (`app/globals.css`: `--signal`, `--hover` cream) already follow this.

## Typography

| Face | Role | Weights and tracking |
| --- | --- | --- |
| **Bootzy TM** (primary) | High-impact headlines, expressive statements, prominent campaign messaging | Regular only (no synthesised bold) |
| **Instrument Sans** (secondary) | Supporting headlines, subheadings, body | Bold for headlines and subheadings; Medium or Regular for body. Tracking −6% on large display text, −3 to −4% on body |
| **IBM Plex Mono** (supporting) | Dates, locations, event information, captions and other functional details | Regular |

**The Ü treatment.** In display headlines and campaign messaging only, a "U" may become "Ü" (e.g. "WHERE ARE Ü TONIGHT?"). Never use it in body copy or functional text.

## Graphic language

- **The two dots** can be a standalone motif, a framing device (e.g. centred at the top of a poster or card), or part of a composition.
- **The Ü symbol** can interact with imagery and type as a playful element.
- **Typographic repetition:** oversized, repeated and cropped type for rhythm and energy.
- **Hand-drawn elements:** scribbles, underlines, arrows and imperfect shapes, in signal orange, to highlight, add movement and add personality. They should feel intuitive and organic, not polished.

## Photography

Photography should feel candid, immersive and authentic: real people, interactions and environments, not staged or polished. Direct flash, movement, atmospheric light and natural imperfections are welcome. It should convey presence and participation. Photos can be combined with expressive type and graphic elements.

## Where the app differs (decisions needed)

- **IBM Plex Mono for functional details.** The owner decided on 1 Dec 2026 that the guidelines rule applies from now on. Dates, locations, event information and captions go in Plex Mono in most places, unless the owner explicitly says otherwise for a surface (the organiser Events cards: Instrument Sans, 27 Dec 2026). This replaces the 13 Nov 2026 rule (mono for machine codes only), which is recorded on `--face-mono` in `app/globals.css`. Before restyling an existing page, show the owner before and after screenshots and wait for approval. New surfaces follow the guidelines from the start.
- **Extra tints.** `app/globals.css` has non-brand tints (`--peach`, `--lilac`, `--sand`, `--panel`, `--tint`, `--night`) and darker orange text shades (`--signal-text`, `--signal-ink`) used for AA small text. New work should stick to the four brand colours plus derived greys. Use the darker orange shades only where small orange text is unavoidable.
- **Display tracking.** Every Bootzy style uses +2% letter spacing, on the website and in the app (owner decision, 23 Dec 2026). On the website it is `--display-tracking: 0.02em` in `app/globals.css`, the only place it is set. The emails' headline images keep the owner's email designs' own +3.5% (`scripts/render-email-display.ts`). The guidelines' −6% applies to large Instrument Sans display text, not to Bootzy.

## Supplement (approved 15 Dec 2026)

[`brand-supplement.md`](brand-supplement.md) covers what the PDF doesn't:

- **Accessibility:** contrast for every colour pair, Bootzy's minimum size and word count, how screen readers hear the Ü, tap targets and the focus ring.
- **Colour:** a warm nine-step grey scale, and error, success and warning colours with their Dark equivalents.
- **Type:** body letter spacing by size.
- **Product rules:** spacing, buttons, inputs, Dark mode, and logo minimum sizes and clear space.
- **Imagery:** hand-drawn marks, photo consent and host-image rules.
- **The Bootzy licence:** its status.

The owner approved it on 15 Dec 2026, and `app/globals.css` and the components follow it. Where it and this page differ, this page wins. It doesn't apply to the emails, which follow the owner's own designs.
