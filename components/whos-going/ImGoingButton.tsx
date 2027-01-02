import { Button, ButtonLink } from "@/components/ui/Button";
import { withNext } from "@/lib/safe-next-path";
import { pillClass } from "./shared";

/**
 * The count-only "I'm going" toggle (tap again to undo), as on an external event (ExternalGoing) and, for a member
 * without a ticket, on a Sheltüh-ticketed one (WhosGoing, docs/architecture/whos-going.md "Interested (going without a ticket)").
 */
export function ImGoingButton({ going, busy, onClick }: { going: boolean; busy: boolean; onClick: () => void }) {
  return (
    <Button variant="outline" size="md" busy={busy} onClick={onClick} className={pillClass} data-im-going="">
      {going ? "Going ✓" : "I’m going"}
    </Button>
  );
}

/** Signed out: the same button, as a link to sign in that comes back to the event. */
export function ImGoingSignInLink({ returnTo }: { returnTo: string }) {
  return (
    <ButtonLink variant="outline" size="md" href={withNext("/login", returnTo)} className={pillClass}>
      I&rsquo;m going
    </ButtonLink>
  );
}
