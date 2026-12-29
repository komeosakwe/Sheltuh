import type { TicketTypeInput } from "@/lib/api/types";
import { calculateBookingFeeCents, calculateOrderSummary } from "@/lib/fees";
import { formatAud } from "@/lib/format";
import { admitsOf, groupsIn, groupOfLabel } from "@/lib/ticket-groups";
import { admitsPatch, groupDisabledReason, groupSizeOptions, MAX_TICKET_DESCRIPTION_LENGTH } from "./draft";
import { FORM_LABEL, FORM_INPUT } from "@/components/dashboard/editor/form-styles";

/** What decides whether a ticket's "People per ticket" shows and can change (group tickets, behind NEXT_PUBLIC_GROUP_TICKETS). */
export interface GroupContext {
  /** The flag is on (and the organiser can sell paid tickets). Off: only an existing group ticket shows it, and (without sales) it can only go back to 1. */
  enabled: boolean;
  /** The event has (or is getting) a seat map: group tickets and seats exclude each other. */
  reservedSeating: boolean;
  /** People sold on this ticket type (`ticketsSold`): its size is frozen once there are any. */
  sold: number;
}

/** The share of the description's limit from which its count shows. */
const DESCRIPTION_COUNT_FROM = 0.8;

/**
 * One ticket type's fields (docs/design/event-editor.md §5.6): name, price, people per ticket (when shown),
 * quantity, and the optional description buyers see under the name, then what the buyer pays and the organiser gets
 * (all-inclusive, from lib/fees.ts). Who pays the booking fee is the event's (the Booking fee card): a ticket has its own
 * choice only where the event's tickets differ (`feeChoice`). A block, not a nested box: the second and later ones are
 * ruled off.
 *
 * A group ticket (one ticket that admits several people) keeps its capacity in PEOPLE (as the API does):
 * above 1 person per ticket, the quantity field is groups (people = groups x people per ticket).
 */
export default function TicketTypeFields({
  ticket,
  index,
  count,
  isAdmin,
  errors,
  groups,
  feeChoice,
  rowHeading = false,
  onChange,
  onRemove,
}: {
  ticket: TicketTypeInput;
  index: number;
  /** How many ticket types there are (Remove only shows when there's more than one). */
  count: number;
  isAdmin: boolean;
  errors: Record<string, string>;
  groups: GroupContext;
  /** Show this ticket's own "Who pays the booking fee?" (while it has a price): the event's tickets differ. */
  feeChoice: boolean;
  /** Inside a row that already shows the ticket's name (the steps page): "Ticket N" is then for screen readers only. */
  rowHeading?: boolean;
  onChange: (patch: Partial<TicketTypeInput>) => void;
  onRemove: () => void;
}) {
  const paid = ticket.priceCents > 0;
  const feeLineId = `ticket-${index}-fee-line`;
  const field = (name: "name" | "price" | "qty" | "lock" | "admits") => `ticket-${index}-${name}`;
  /** A field's error wiring: aria-invalid, and aria-describedby pointing at its error, while it has one. */
  const invalid = (key: string) => ({
    "aria-invalid": errors[key] ? (true as const) : undefined,
    "aria-describedby": errors[key] ? `${key}-error` : undefined,
  });
  const error = (key: string) =>
    errors[key] ? (
      <p id={`${key}-error`} className="text-sm text-danger error-icon">
        {errors[key]}
      </p>
    ) : null;
  const description = ticket.description ?? "";
  const nearLimit = description.length >= MAX_TICKET_DESCRIPTION_LENGTH * DESCRIPTION_COUNT_FROM;
  // Sequential release: only a general admission ticket after the first can wait for the one above it.
  const canWait = index > 0 && ticket.seated !== true;
  const admits = admitsOf(ticket);
  const isGroup = admits > 1;
  // Off, only a group ticket that already exists shows its size (without sales it can go back to 1); otherwise it's not shown at all.
  const showPeople = groups.enabled || isGroup;
  const peopleReason = groupDisabledReason(ticket, groups);
  const groupCount = groupsIn(ticket, Math.max(ticket.quantityAvailable, 0));
  return (
    <div className={`flex flex-col gap-3 ${index > 0 ? "border-t border-surface-border pt-5" : ""}`.trim()}>
      <div
        className={
          !rowHeading ? "flex items-center justify-between gap-3" : count > 1 ? "flex items-center justify-end gap-3" : "sr-only"
        }
      >
        <p className={rowHeading ? "sr-only" : FORM_LABEL}>Ticket {index + 1}</p>
        {count > 1 && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex min-h-11 items-center text-sm text-danger underline underline-offset-2"
          >
            Remove this ticket type
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={field("name")} className={FORM_LABEL}>
            Name
          </label>
          <input
            id={field("name")}
            value={ticket.name}
            onChange={(e) => onChange({ name: e.target.value })}
            {...invalid(field("name"))}
            className={FORM_INPUT}
          />
          {error(field("name"))}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={field("price")} className={FORM_LABEL}>
            {isGroup ? "Price per group (A$)" : "Price (A$)"}
          </label>
          <input
            id={field("price")}
            type="number"
            min={0}
            step={0.5}
            value={ticket.priceCents / 100}
            onChange={(e) => onChange({ priceCents: Math.round(Number(e.target.value) * 100) || 0 })}
            {...invalid(field("price"))}
            className={FORM_INPUT}
          />
          {error(field("price"))}
        </div>
        {showPeople && (
          <div className="flex flex-col gap-1">
            <label htmlFor={field("admits")} className={FORM_LABEL}>
              People per ticket
            </label>
            <select
              id={field("admits")}
              value={admits}
              disabled={peopleReason !== null}
              onChange={(e) => onChange(admitsPatch(ticket, Number(e.target.value)))}
              aria-describedby={
                [peopleReason ? `${field("admits")}-hint` : null, errors[field("admits")] ? `${field("admits")}-error` : null]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              aria-invalid={errors[field("admits")] ? true : undefined}
              className={FORM_INPUT}
            >
              {groupSizeOptions(ticket, groups.enabled).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            {peopleReason && (
              <p id={`${field("admits")}-hint`} className="meta text-muted">
                {peopleReason}
              </p>
            )}
            {error(field("admits"))}
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor={field("qty")} className={FORM_LABEL}>
            {isGroup ? "Groups available" : "Quantity available"}
          </label>
          <input
            id={field("qty")}
            type="number"
            min={1}
            value={isGroup ? groupCount : ticket.quantityAvailable}
            onChange={(e) => {
              const typed = Number(e.target.value) || 0;
              // Groups are whole: 2.5 groups of 4 would be 10 people. Truncated as typed.
              onChange({ quantityAvailable: isGroup ? Math.trunc(typed) * admits : typed });
            }}
            aria-invalid={errors[field("qty")] ? true : undefined}
            aria-describedby={
              [isGroup ? `${field("qty")}-hint` : null, errors[field("qty")] ? `${field("qty")}-error` : null]
                .filter(Boolean)
                .join(" ") || undefined
            }
            className={FORM_INPUT}
          />
          {isGroup && (
            <p id={`${field("qty")}-hint`} className="meta text-muted tabular-nums">
              {groupCount * admits} people in total
            </p>
          )}
          {error(field("qty"))}
        </div>
        {feeChoice && paid && (
          <div className="flex flex-col gap-1">
            <label htmlFor={`ticket-${index}-fee-policy`} className={FORM_LABEL}>
              Who pays the booking fee?
            </label>
            <select
              id={`ticket-${index}-fee-policy`}
              value={ticket.feePolicy}
              onChange={(e) => onChange({ feePolicy: e.target.value as TicketTypeInput["feePolicy"] })}
              aria-describedby={feeLineId}
              className={FORM_INPUT}
            >
              <option value="organiser-absorbs">Organiser pays</option>
              <option value="buyer-pays">Buyer pays</option>
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`ticket-${index}-description`} className={FORM_LABEL}>
            Description (optional)
          </label>
          <textarea
            id={`ticket-${index}-description`}
            rows={2}
            maxLength={MAX_TICKET_DESCRIPTION_LENGTH}
            value={description}
            onChange={(e) => onChange({ description: e.target.value })}
            aria-describedby={nearLimit ? `ticket-${index}-description-count` : undefined}
            className={FORM_INPUT}
          />
          {/* The count only near the limit (the box stops at it). */}
          {nearLimit && (
            <p id={`ticket-${index}-description-count`} className="meta self-end text-muted tabular-nums">
              {description.length}/{MAX_TICKET_DESCRIPTION_LENGTH}
            </p>
          )}
        </div>
        {canWait && (
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor={field("lock")} className="flex min-h-11 items-center gap-2 text-sm text-foreground">
              <input
                id={field("lock")}
                type="checkbox"
                checked={ticket.opensAfterPrevious === true}
                onChange={(e) => onChange({ opensAfterPrevious: e.target.checked })}
                {...invalid(field("lock"))}
              />
              Opens when the ticket above sells out
            </label>
            {error(field("lock"))}
          </div>
        )}
      </div>
      <p id={feeLineId} data-ticket-fee-line="" className="text-sm leading-5 text-foreground">
        {paid ? (
          <>
            Buyer pays{" "}
            <span className="font-semibold tabular-nums">
              {formatAud(calculateOrderSummary(ticket.priceCents, 1, ticket.feePolicy).totalCents)}
            </span>
            {isGroup ? ` per ${groupOfLabel(admits).toLowerCase()}` : ""}. {isAdmin ? "Organiser gets" : "You get"}{" "}
            <span className="font-semibold tabular-nums">{formatAud(organiserGetsCents(ticket))}</span>.
          </>
        ) : (
          "No booking fee."
        )}
      </p>
    </div>
  );
}

/** The organiser's share of one paid ticket: its price, less the booking fee when they pay it. */
function organiserGetsCents({ priceCents, feePolicy }: Pick<TicketTypeInput, "priceCents" | "feePolicy">): number {
  return feePolicy === "buyer-pays" ? priceCents : Math.max(priceCents - calculateBookingFeeCents(priceCents), 0);
}
