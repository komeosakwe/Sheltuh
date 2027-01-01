import { adminGetEventAlbum } from "@/lib/server/handlers/event-album";
import { route } from "@/lib/server/route";

export const GET = route(adminGetEventAlbum);
