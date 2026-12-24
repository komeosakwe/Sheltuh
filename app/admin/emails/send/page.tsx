import type { Metadata } from "next";
import AdminPage from "@/components/admin/AdminPage";
import SendEmailForm from "@/components/admin/SendEmailForm";

export const metadata: Metadata = { title: "Send an email — Sheltüh admin" };

export default function AdminSendEmailPage() {
  return (
    <AdminPage
      crumbs={[
        { href: "/admin", label: "Admin" },
        { href: "/admin/emails", label: "Emails" },
      ]}
      title="Send an email"
      width="wide"
      intro="Send one of our organiser emails to one person, now. Check the preview, then confirm."
    >
      <SendEmailForm />
    </AdminPage>
  );
}
