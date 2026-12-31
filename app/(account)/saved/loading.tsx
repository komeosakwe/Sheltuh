import { SAVED_HEAD } from "@/components/account/account-heads";
import AccountPageHead from "@/components/account/AccountPageHead";
import SavedCardsLoading from "@/components/favourites/SavedLoading";

/** Saved the moment it's opened, as the page first draws itself (SavedPageContent): the title, then the cards' shapes. */
export default function SavedPageLoading() {
  return (
    <>
      <AccountPageHead {...SAVED_HEAD} />
      <SavedCardsLoading />
    </>
  );
}
