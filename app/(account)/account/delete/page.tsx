import type { Metadata } from "next";
import AccountDeletion from "@/components/account/AccountDeletion";

// Indexable: it's the Google Play account deletion URL, so it explains itself to anyone signed out.
export const metadata: Metadata = {
  title: "Delete your account — Sheltüh",
  description: "How to delete your Sheltüh account in the app or on the web, what’s deleted and what’s kept.",
};

/** Delete your account (docs/design/account-deletion.md §5.2), in the account frame. */
export default function DeleteAccountPage() {
  return <AccountDeletion />;
}
