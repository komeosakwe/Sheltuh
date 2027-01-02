/**
 * The content board (/admin/content; docs/architecture-content-board.md) is
 * dark-launched behind NEXT_PUBLIC_CONTENT_BOARD (.env.example): "1" shows it
 * in the admin console and opens its API to admins and the sales role.
 * Anything else hides the link, and the page and every /api/admin/content
 * route are a 404.
 *
 * A literal `process.env.NEXT_PUBLIC_…` reference, read when called: Next
 * inlines it at build time (redeploy after changing it), and tests can stub it.
 */
export function contentBoardEnabled(): boolean {
  return process.env.NEXT_PUBLIC_CONTENT_BOARD === "1";
}
