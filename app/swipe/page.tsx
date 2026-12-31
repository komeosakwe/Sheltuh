import type { Metadata } from "next";
import { HomeEventsProvider } from "@/components/home/HomeEventsProvider";
import SwipeFeed from "@/components/swipe/SwipeFeed";
import { NOINDEX_FOLLOW } from "@/lib/share-metadata";

export const metadata: Metadata = { title: "Swipe events | Sheltüh", robots: NOINDEX_FOLLOW };

export default function SwipePage() {
  return (
    <HomeEventsProvider>
      <SwipeFeed />
    </HomeEventsProvider>
  );
}
