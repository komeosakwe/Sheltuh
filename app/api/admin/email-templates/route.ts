import { adminListEmailTemplates } from "@/lib/server/handlers/admin-email-templates";
import { route } from "@/lib/server/route";

export const GET = route(adminListEmailTemplates);
