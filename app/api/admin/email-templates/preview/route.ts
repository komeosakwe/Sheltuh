import { adminPreviewEmailTemplate } from "@/lib/server/handlers/admin-email-templates";
import { route } from "@/lib/server/route";

export const POST = route(adminPreviewEmailTemplate);
