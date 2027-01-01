import type { Metadata, ResolvingMetadata } from "next";
import { notFound } from "next/navigation";
import MarketingPage from "@/components/marketing/MarketingPage";
import { MARKETING_DESCRIPTION, MARKETING_TITLE } from "@/components/marketing/marketing-content";
import { MARKETING_HREF, marketingPageEnabled } from "@/lib/marketing-flag";
import { staticPageMetadata } from "@/lib/share-metadata";

export function generateMetadata(_props: PageProps<"/marketing">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: MARKETING_TITLE, description: MARKETING_DESCRIPTION, path: MARKETING_HREF }, parent);
}

/** Marketing for your event: static, readable signed out. A 404 unless NEXT_PUBLIC_MARKETING_PAGE is on (lib/marketing-flag.ts). */
export default function Marketing() {
  if (!marketingPageEnabled()) notFound();
  return <MarketingPage />;
}
