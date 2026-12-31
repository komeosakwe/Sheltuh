import { SETTINGS_COLUMN, SETTINGS_HEAD, settingsSectionClass } from "@/components/account/account-heads";
import AccountPageHead from "@/components/account/AccountPageHead";
import { LoadingState } from "@/components/ui/ProgressLoader";

/** Settings the moment it's opened, as the page first draws itself (AccountContent): the title, then the loader. */
export default function SettingsLoading() {
  return (
    <>
      <AccountPageHead {...SETTINGS_HEAD} />
      <div className={SETTINGS_COLUMN}>
        <LoadingState text="Loading your account…" className={settingsSectionClass} />
      </div>
    </>
  );
}
