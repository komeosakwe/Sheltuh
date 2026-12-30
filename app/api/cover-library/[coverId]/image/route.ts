import { getLibraryCoverImage } from "@/lib/server/handlers/cover-library";
import { route } from "@/lib/server/route";

export const GET = route(getLibraryCoverImage);
