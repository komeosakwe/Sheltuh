import { deleteContentItem, updateContentItem } from "@/lib/server/handlers/content-board";
import { route } from "@/lib/server/route";

export const PATCH = route(updateContentItem);
export const DELETE = route(deleteContentItem);
