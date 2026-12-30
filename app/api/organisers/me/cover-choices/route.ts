import { getMyCoverChoices } from "@/lib/server/handlers/cover-library";
import { route } from "@/lib/server/route";

export const GET = route(getMyCoverChoices);
