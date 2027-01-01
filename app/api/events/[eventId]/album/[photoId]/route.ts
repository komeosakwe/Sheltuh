import { deleteAlbumPhoto } from "@/lib/server/handlers/event-album";
import { route } from "@/lib/server/route";

export const DELETE = route(deleteAlbumPhoto);
