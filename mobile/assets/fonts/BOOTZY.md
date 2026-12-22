# Bootzy-Regular.otf

The owner's licensed **Bootzy TM, Regular** (name table "Bootzy TM", 202 characters), converted from the web's
`app/fonts/bootzy/Bootzy-Regular.woff2` back to OpenType (CFF) with fontTools. Outlines, metrics and names are
unchanged. The app loads it as `Bootzy-Regular` (`src/theme/fonts.ts`) for App v8's display styles only.

Bootzy is a commercial font, not open source, so it is not on the app's open-source credits screen. It is licensed
to Sheltüh: don't reuse this file outside Sheltüh.

Regular is the only weight: never set a weight on a Bootzy style, so nothing is synthesised. It has no `·`, `…`,
`→`, `×`, macrons or no-break space; `src/ui/display-runs.ts` sets those in Instrument Sans.
