import type { Metadata } from "next";
import AccountDeletion from "@/components/account/AccountDeletion";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";

// Indexable: signed out, it explains how to delete an account, what's deleted and what's kept.
export const metadata: Metadata = {
  title: "Delete your account — Sheltüh",
  description: "How to delete your Sheltüh account, what’s deleted and what’s kept.",
};

/** Delete your account (docs/architecture.md, "Account deletion"), in the account frame. */
export default function DeleteAccountPage() {
  return <AccountDeletion selfServe={accountDeletionEnabled()} />;
}
