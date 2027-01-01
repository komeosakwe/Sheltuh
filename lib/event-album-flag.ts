/**
 * The event album's two switches (docs/architecture.md, "Event album";
 * .env.example). Both off by default, and both enforced by the server:
 *
 *   - NEXT_PUBLIC_EVENT_ALBUM_VIEWING: "1" serves photos to members (the
 *     album's pages, single downloads, the album's summary in the chat's
 *     state). Anything else and those routes answer 503 `event_album_off`,
 *     and uploads with them: the kill switch for handing out photo links.
 *     Moderation (hiding, removing, reports, deleting your own photo) and the
 *     admin's view don't depend on it.
 *   - NEXT_PUBLIC_EVENT_ALBUM: "1" lets members add photos (upload addresses
 *     and adding an upload). Anything else and those answer 503
 *     `album_uploads_off`. Needs viewing on too.
 *
 * Literal `process.env.NEXT_PUBLIC_…` references, read when called: Next
 * inlines them at build time (redeploy after changing one), and tests can
 * stub them.
 */
export function eventAlbumViewingEnabled(): boolean {
  return process.env.NEXT_PUBLIC_EVENT_ALBUM_VIEWING === "1";
}

export function eventAlbumUploadsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_EVENT_ALBUM === "1";
}
