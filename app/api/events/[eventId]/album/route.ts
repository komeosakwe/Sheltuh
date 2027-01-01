import { addAlbumPhoto, getEventAlbum } from "@/lib/server/handlers/event-album";
import { route } from "@/lib/server/route";

// Adding a photo fetches, re-encodes and writes it (lib/server/album-image.ts).
export const maxDuration = 60;

export const GET = route(getEventAlbum);
export const POST = route(addAlbumPhoto);
