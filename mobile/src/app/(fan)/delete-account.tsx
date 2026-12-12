import { DeleteAccountScreen } from "~/fan/delete-account/DeleteAccountScreen";

/**
 * Delete account (docs/design/account-deletion.md §5.6), from Me and from About. Outside account/, so a signed-in
 * account isn't sent away from it (src/fan/member/leave-account.ts), and a sign-in from here comes back to it.
 */
export default function DeleteAccountRoute() {
  return <DeleteAccountScreen />;
}
