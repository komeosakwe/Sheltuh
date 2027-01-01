import { removeAlbumPhoto } from "@/lib/server/handlers/event-album";
import { route } from "@/lib/server/route";

export const POST = route(removeAlbumPhoto);
