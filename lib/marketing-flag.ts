/**
 * The marketing-services page (/marketing) and every way to it (the home page's For organisers card, the dashboard
 * Overview's card, /organisers, /pricing's second plan and the footer) are behind NEXT_PUBLIC_MARKETING_PAGE
 * (.env.example): "1" shows them. Anything else (the default) hides every link, and /marketing is a 404.
 *
 * A literal `process.env.NEXT_PUBLIC_…` reference, read when called: Next inlines it at build time (redeploy after
 * changing it), and tests can stub it.
 */
export function marketingPageEnabled(): boolean {
  return process.env.NEXT_PUBLIC_MARKETING_PAGE === "1";
}

/** The marketing-services page. */
export const MARKETING_HREF = "/marketing";
