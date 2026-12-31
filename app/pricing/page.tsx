import type { Metadata, ResolvingMetadata } from "next";
import PricingPage from "@/components/pricing/PricingPage";
import { describeBookingFeeShort } from "@/lib/fees";
import { PRICING_HREF } from "@/lib/plans";
import { inheritedShareImages, pageShareMetadata, siteOrigin } from "@/lib/share-metadata";

export async function generateMetadata(_props: PageProps<"/pricing">, parent: ResolvingMetadata): Promise<Metadata> {
  return pageShareMetadata(
    {
      title: "Event Ticketing Fees & Pricing | Sheltüh",
      description: `Host events on Sheltüh for A$0 a month. The ticket fee is ${describeBookingFeeShort()} per paid ticket, with no fee on free tickets.`,
      path: PRICING_HREF,
    },
    siteOrigin(),
    await inheritedShareImages(parent),
  );
}

export default function Pricing() {
  return <PricingPage />;
}
