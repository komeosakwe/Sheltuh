# Bootzy

`Bootzy-Regular.woff2` is the display face (`--face-display`, the `display-*`
type styles). It is the owner-supplied **Bootzy TM, Regular** (name table:
"Version 1.000;;BootzyTM;2024;FL800"), converted from the supplied OTF to WOFF2
with fontTools. Same character map (202 characters), outlines, metrics, kerning
and names as the OTF; its digital-signature table (DSIG) is dropped, as WOFF2
conversion does.

It is trimmed to what browsers draw by default (30 Dec 2026): the optional
alternates the site never switches on (`salt`, `ss01`, `ss02`, `aalt`) and
the 44 glyphs only they reach are left out. The contextual alternates (`calt`,
on by default, so part of how Bootzy looks) and kerning are kept whole. 130 KB
to 111 KB. `app/fonts.ts` preloads it on every route, so on a phone it shares
the first second with the stylesheet and the page's main photo: the smaller
file lets those arrive sooner. Every kept glyph's outline and advance width is
unchanged, and Chrome draws all 202 characters and sample headlines
pixel-for-pixel the same with either file (at 1x and 2x). If the site ever uses
`font-feature-settings: "ss01"` (or `ss02`, `salt`), rebuild from the OTF
without the trimming step.

## Licence

Bootzy is a commercial font, not open source. The web-embedding licence is
held by the owner; the licence text isn't in this repo yet. Add it here
(`LICENSE.txt` or the vendor's PDF) when the owner provides it. Don't reuse
the file outside this site.

## Coverage

202 characters: Basic Latin (no `*` or `~`), Latin-1 letters including `ü` and
`Ü`, and a few Latin Extended-A letters. It has no `·`, `…`, `→`, `×`,
macrons or no-break space. `app/fonts.ts` loads it with
`adjustFontFallback: false`, so any character it lacks falls through
`--face-display` to Instrument Sans rather than to a size-adjusted Arial.

## Rebuilding the WOFF2

A one-off dev step, only if the owner sends a new OTF:

    python3 -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools brotli
    /tmp/ft/bin/pyftsubset Bootzy.otf --unicodes='*' --flavor=woff2 \
      --name-IDs='*' --name-languages='*' --name-legacy --notdef-outline --notdef-glyph \
      --output-file=app/fonts/bootzy/Bootzy-Regular.woff2

pyftsubset's default layout features keep `calt` and `kern` and drop the
optional alternates; `--unicodes='*'` keeps every character.
