import { notFound } from "next/navigation";

// Rendered per request, never prerendered: proxy.ts gives every /messages address a Content Security Policy with a
// fresh nonce, which Next puts on a page's scripts while rendering (a prerendered page would have none). lib/csp.ts.
export const dynamic = "force-dynamic";

/**
 * Any /messages address with no page of its own: the site's not-found page, rendered for the request
 * instead of served from its prerendered copy, so its scripts carry the request's nonce. In this
 * route group so it sits outside the /messages layout (app/(account)/messages/layout.tsx), straight under the
 * root layout as the not-found page always is: the same page and the same 404 as anywhere else.
 */
export default function MessagesNotFound() {
  notFound();
}
