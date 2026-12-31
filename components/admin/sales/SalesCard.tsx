import type { ReactNode } from "react";
import InitialsAvatar from "@/components/ui/InitialsAvatar";
import { personTitle, personValueCents, type SalesAdmin, type SalesBoardCard } from "@/lib/sales";
import { adminCardClass, adminTextButtonClass, T } from "../admin-ui";
import { DoNotContact, EventTag, NeedsYou } from "./sales-parts";
import { contactName, needText, shortDollars } from "./sales-text";

/**
 * Someone on the board (docs/design/sales-crm.md §5.2): who, why they need
 * you, what they're worth, whose they are, and Move. The name's button covers
 * the card and opens their record. `foot` replaces the last line while the
 * card is dragged.
 */
export default function SalesCard({
  card: { person, task, needsYou },
  admins,
  today,
  saving = false,
  faded = false,
  foot,
  onOpen,
  onMove,
}: {
  card: SalesBoardCard;
  admins: readonly SalesAdmin[];
  today: string;
  /** A move is being saved: they're already in the new column. */
  saving?: boolean;
  /** Where a dragged card came from. */
  faded?: boolean;
  foot?: ReactNode;
  onOpen?: () => void;
  onMove?: () => void;
}) {
  const title = personTitle(person);
  const contact = contactName(person);
  const value = personValueCents(person);
  const owner = admins.findIndex((admin) => admin.id === person.ownerId);

  return (
    <div
      data-sales-card={person.id}
      className={`${adminCardClass} relative flex min-w-0 flex-col p-4 outline-foreground hover:!border-foreground has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 lg:p-3 lg:pointer-fine:cursor-grab ${
        foot ? "!border-foreground" : ""
      } ${faded ? "opacity-40" : saving ? "opacity-60" : ""}`}
    >
      <button
        type="button"
        data-card-link=""
        onClick={onOpen}
        className={`text-left after:absolute after:inset-0 after:rounded-card lg:pointer-fine:cursor-grab ${T.bodySStrong} ${person.doNotContact ? "text-muted" : ""}`}
      >
        <span className="line-clamp-2 break-words">{title}</span>
      </button>
      {contact && <p className="truncate text-xs leading-[1.3] text-muted">{contact}</p>}
      <p className="mt-2 empty:hidden">
        <EventTag person={person} today={today} />
      </p>
      {person.doNotContact ? (
        <p className={`mt-2 ${T.tag}`}>
          <DoNotContact />
        </p>
      ) : (
        needsYou &&
        task && (
          <p className={`mt-2 ${T.tag}`}>
            <NeedsYou>
              <span className="line-clamp-2">{needText({ person, task }, today)}</span>
            </NeedsYou>
          </p>
        )
      )}
      {foot ? (
        <p className={`mt-2 flex min-h-8 items-center break-words ${T.tag}`}>{foot}</p>
      ) : (
        <div className="-mb-3 flex flex-wrap items-center gap-x-2 lg:-mb-2">
          {value !== null && <span className={T.monoS}>{shortDollars(value)}</span>}
          {owner >= 0 && (
            <>
              <InitialsAvatar name={admins[owner].name} index={owner} size="xs" />
              <span className="sr-only">{`Owner: ${admins[owner].name}`}</span>
            </>
          )}
          <button
            type="button"
            data-sales-move=""
            aria-label={`Move ${title}`}
            aria-disabled={saving || undefined}
            onClick={saving ? undefined : onMove}
            className={`${adminTextButtonClass} relative z-10 -mr-1 ml-auto aria-disabled:cursor-not-allowed aria-disabled:no-underline lg-fine:min-h-10`}
          >
            Move
          </button>
        </div>
      )}
    </div>
  );
}
