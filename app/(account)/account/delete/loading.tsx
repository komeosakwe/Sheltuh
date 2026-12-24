import { DELETE_HEAD } from "@/components/account/account-heads";
import { DeletionColumn } from "@/components/account/AccountDeletion";
import AccountPageHead from "@/components/account/AccountPageHead";
import { LoadingState } from "@/components/ui/ProgressLoader";

/** Delete your account the moment it's opened, as the page first draws itself (AccountDeletion): the title, then the loader. */
export default function DeleteAccountLoading() {
  return (
    <DeletionColumn>
      <AccountPageHead {...DELETE_HEAD} />
      <LoadingState text="Loading your account…" />
    </DeletionColumn>
  );
}
