import { deleteMyInterest, getMyInterest, putMyInterest } from "@/lib/server/handlers/interest";
import { route } from "@/lib/server/route";

export const GET = route(getMyInterest);
export const PUT = route(putMyInterest);
export const DELETE = route(deleteMyInterest);
