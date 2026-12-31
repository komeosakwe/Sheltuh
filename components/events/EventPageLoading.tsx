import { DotsLoader } from "@/components/brand/DotsMark";

/**
 * The event page while it loads (docs/design/brand-direction-one.md §6.14): the loader, centred in the
 * page column. Shown by LiveEventDetails while it fetches an event the server didn't render (one that isn't
 * published, or a failed read). A polite status says "Loading event" once. Not a route loading.tsx: that would
 * put the server-rendered event out of line in the HTML, behind this loader (tests/RouteLoading.test.tsx).
 */
export default function EventPageLoading() {
  return (
    <div className="mx-auto flex max-w-6xl justify-center px-5 py-20 sm:px-8">
      <DotsLoader announce label="Loading event" />
    </div>
  );
}
