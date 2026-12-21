import { confirmNewsletter } from "@/lib/server/handlers/newsletter";
import { route } from "@/lib/server/route";

export const POST = route(confirmNewsletter);
