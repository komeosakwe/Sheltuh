import type { MetadataRoute } from "next";
import { buildRobots } from "@/lib/robots";
import { siteOrigin } from "@/lib/share-metadata";

/** /robots.txt: the public pages may be crawled, the private areas may not (lib/robots.ts), and where the sitemap is. */
export default function robots(): MetadataRoute.Robots {
  return buildRobots(siteOrigin());
}
