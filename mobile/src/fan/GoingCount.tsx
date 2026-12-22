import { AppText } from "~/ui/AppText";

/** "113 going" (docs/design/app-fan-b1.md §6.3 item 6): the public count only. Not tappable, no faces (B6). */
export function GoingCount({ count }: { count: number | null }) {
  if (count === null) return null;
  return <AppText variant="metaM">{`${count.toLocaleString("en-AU")} going`}</AppText>;
}
