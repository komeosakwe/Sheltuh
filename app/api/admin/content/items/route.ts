import { createContentItem } from "@/lib/server/handlers/content-board";
import { route } from "@/lib/server/route";

export const POST = route(createContentItem);
