import type { ShareMethod } from "@/lib/api/types";

/** What each share method is called on the admin's Shares page (docs/architecture.md, "Share counts"). */
export const SHARE_METHOD_LABELS: Record<ShareMethod, string> = {
  native_share: "Share button (share sheet)",
  copy_link: "Link copied",
  instagram_story: "Story card shared",
  story_download: "Story card saved",
  whatsapp: "WhatsApp",
  messages: "Messages",
  email: "Email",
  app_share: "App share sheet",
};
