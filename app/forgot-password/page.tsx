import type { Metadata } from "next";
import AuthShell from "@/components/auth/AuthShell";
import ForgotPasswordForm from "@/components/auth/ForgotPasswordForm";
import LegalNote from "@/components/auth/LegalNote";
import { NOINDEX_FOLLOW } from "@/lib/share-metadata";

export const metadata: Metadata = { title: "Reset your password — Sheltüh", robots: NOINDEX_FOLLOW };

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  const { next } = await searchParams;
  return (
    <AuthShell title="Reset your password">
      <ForgotPasswordForm next={Array.isArray(next) ? next[0] : next} />
      <LegalNote />
    </AuthShell>
  );
}
