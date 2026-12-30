import { adminDeleteLibraryCover, adminUpdateLibraryCover } from "@/lib/server/handlers/cover-library";
import { route } from "@/lib/server/route";

export const PATCH = route(adminUpdateLibraryCover);
export const DELETE = route(adminDeleteLibraryCover);
