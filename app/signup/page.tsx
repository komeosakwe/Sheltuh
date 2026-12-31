import type { Metadata } from "next";
import AuthShell from "@/components/auth/AuthShell";
import OAuthButtons from "@/components/auth/OAuthButtons";
import SignupForm from "@/components/auth/SignupForm";
import { NOINDEX_FOLLOW } from "@/lib/share-metadata";

export const metadata: Metadata = { title: "Sign up — Sheltüh", robots: NOINDEX_FOLLOW };

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const { next: raw } = await searchParams;
  const next = Array.isArray(raw) ? raw[0] : raw;
  return (
    <AuthShell title="Create an account">
      {/* Apple and Google (when enabled) and the "or" divider: their labels say what they do. */}
      <OAuthButtons next={next} legal={false} />
      {/* The page's one privacy line is inside the form, under Sign up. */}
      <SignupForm next={next} />
    </AuthShell>
  );
}
