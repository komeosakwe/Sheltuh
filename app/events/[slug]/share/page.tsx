import type { Metadata } from "next";
import { notFound } from "next/navigation";
import EventSharePage from "@/components/share/EventSharePage";
import { isApiConfigured } from "@/lib/api/client";
import { getEventBySlug } from "@/lib/data";

interface SharePageProps {
  params: Promise<{ slug: string }>;
}

/** Shared from someone's phone, not a page to find in search. */
export const metadata: Metadata = { title: "Share", robots: { index: false, follow: false } };

/** The story share screen for an event (components/share/EventSharePage.tsx). */
export default async function SharePage({ params }: SharePageProps) {
  const { slug } = await params;
  if (isApiConfigured) return <EventSharePage slug={slug} />;
  const event = await getEventBySlug(slug);
  if (!event) notFound();
  return <EventSharePage slug={slug} demo={event} />;
}
