import { serialiseJsonLd, type JsonLdObject } from "@/lib/event-json-ld";

/**
 * Structured data for search engines, as Next's JSON-LD guide has it: a native
 * `<script type="application/ld+json">` rendered on the server with the page.
 * It is data, never run (a browser executes only script types it knows as
 * JavaScript), so a Content Security Policy's `script-src` doesn't apply to it
 * and it needs no nonce or hash. The text is escaped so nothing in it can end
 * the element (serialiseJsonLd).
 */
export default function JsonLd({ data }: { data: JsonLdObject }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serialiseJsonLd(data) }} />;
}
