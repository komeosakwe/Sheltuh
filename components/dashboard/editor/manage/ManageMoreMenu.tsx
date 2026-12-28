import DashMenu from "@/components/dashboard/ui/DashMenu";
import { manageButtonClass } from "@/components/dashboard/editor/manage/ManageParts";
import { manageMoreItems } from "@/components/dashboard/editor/manage/manage-more-items";

/** The Manage event page's More ⋯ menu (its items: manage-more-items.ts). */
export function ManageMoreMenu(props: Parameters<typeof manageMoreItems>[0]) {
  const moreItems = manageMoreItems(props);
  return (
    <DashMenu label={<>More ⋯</>} menuLabel="More actions" triggerClassName={manageButtonClass("outline")} items={moreItems} look="list" />
  );
}
