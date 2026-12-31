import { setWhosGoing } from "@/lib/server/handlers/whos-going-setting";
import { route } from "@/lib/server/route";

export const PUT = route(setWhosGoing);
