import { adminAddLibraryCover, adminListCoverLibrary } from "@/lib/server/handlers/cover-library";
import { route } from "@/lib/server/route";

export const GET = route(adminListCoverLibrary);
export const POST = route(adminAddLibraryCover);
