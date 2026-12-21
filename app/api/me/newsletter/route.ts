import { getMyNewsletter, putMyNewsletter } from "@/lib/server/handlers/newsletter";
import { route } from "@/lib/server/route";

export const GET = route(getMyNewsletter);
export const PUT = route(putMyNewsletter);
