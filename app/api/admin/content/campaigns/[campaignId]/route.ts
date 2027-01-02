import { deleteContentCampaign, updateContentCampaign } from "@/lib/server/handlers/content-board";
import { route } from "@/lib/server/route";

export const PATCH = route(updateContentCampaign);
export const DELETE = route(deleteContentCampaign);
