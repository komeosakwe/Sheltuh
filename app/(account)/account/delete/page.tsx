import type { Metadata } from "next";
import AccountDeletion from "@/components/account/AccountDeletion";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";

// Indexable: it's the Google Play account deletion URL, so it explains itself to anyone signed out.
export const metadata: Metadata = {
  title: "Delete your account — Sheltüh",
  description: "How to delete your Sheltüh account, what’s deleted and what’s kept.",
};

/** Delete your account (docs/architecture.md, "Account deletion"), in the account frame. */
export default function DeleteAccountPage() {
  return <AccountDeletion selfServe={accountDeletionEnabled()} />;
}
