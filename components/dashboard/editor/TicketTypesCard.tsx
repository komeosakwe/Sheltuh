import { PayoutsNeededNotice } from "@/components/dashboard/PayoutsRequired";
import EditorCard from "@/components/dashboard/editor/EditorCard";
import TicketTypeFields from "@/components/dashboard/editor/TicketTypeFields";
import type { AdminEventRecord, EventRecord, TicketTypeInput } from "@/lib/api/types";
import { formatAud } from "@/lib/format";
import { type TicketingMode } from "@/lib/ticketing";
import { type FeePolicy } from "@/lib/types";
import { newTicketType } from "@/components/dashboard/editor/editor-helpers";
import { errorId } from "@/components/dashboard/editor/editor-ids";
import type { Dispatch, SetStateAction } from "react";

export interface TicketTypesCardProps {
  ticketingMode: TicketingMode;
  ticketTypes: TicketTypeInput[];
  setTicketTypes: Dispatch<SetStateAction<TicketTypeInput[]>>;
  /** Who pays the booking fee on a ticket added now. */
  newTicketFeePolicy: () => FeePolicy;
  errors: Record<string, string>;
  groupsEnabled: boolean;
  reservedSeating: boolean;
  addGroupTicket: () => void;
  payoutsNeeded: boolean;
  isAdmin: boolean;
  savedRecord: EventRecord | undefined;
  initial: EventRecord | AdminEventRecord | undefined;
  /** The paid tickets don't all have the same fee policy: each then has its own choice. */
  feesDiffer: boolean;
  updateTicket: (index: number, patch: Partial<TicketTypeInput>) => void;
  removeTicket: (index: number) => void;
}

/** The ticket types, each with its fields, and the buttons that add one (the Manage event page's and the admin's). */
export function TicketTypesCard({
  ticketingMode,
  ticketTypes,
  setTicketTypes,
  newTicketFeePolicy,
  errors,
  groupsEnabled,
  reservedSeating,
  addGroupTicket,
  payoutsNeeded,
  isAdmin,
  savedRecord,
  initial,
  feesDiffer,
  updateTicket,
  removeTicket,
}: TicketTypesCardProps) {
  return (
    <>
      {ticketingMode === "sheltuh" && (
        <EditorCard
          title="Ticket types"
          action={
            <div className="flex flex-wrap gap-2 sm:justify-end">
              <button
                id="add-ticket-type"
                type="button"
                // A ticket added after another waits for the one above to sell out by default
                // (owner decision, Nov 2026: releases); one untick sells them side by side.
                onClick={() => setTicketTypes((prev) => [...prev, { ...newTicketType(newTicketFeePolicy()), opensAfterPrevious: prev.length > 0 }])}
                aria-describedby={errors.ticketTypes ? errorId("ticketTypes") : undefined}
                className="btn btn-outline min-h-11 shrink-0"
              >
                Add ticket type
              </button>
              {/* Group tickets (NEXT_PUBLIC_GROUP_TICKETS): beside it, not in a sub-setting. Not with a seat map. */}
              {groupsEnabled && !reservedSeating && (
                <button id="add-group-ticket" type="button" onClick={addGroupTicket} className="btn btn-outline min-h-11 shrink-0">
                  Add a group ticket
                </button>
              )}
            </div>
          }
        >
          {payoutsNeeded && <PayoutsNeededNotice />}
          {errors.ticketTypes && (
            <p id="ticketTypes-error" className="text-sm text-danger error-icon">
              {errors.ticketTypes}
            </p>
          )}
          {ticketTypes.map((ticket, index) => (
            <TicketTypeFields
              key={ticket.id}
              ticket={ticket}
              index={index}
              count={ticketTypes.length}
              isAdmin={isAdmin}
              errors={errors}
              groups={{
                enabled: groupsEnabled,
                reservedSeating,
                sold: (savedRecord ?? initial)?.ticketsSold?.[ticket.id] ?? 0,
              }}
              feeChoice={feesDiffer}
              onChange={(patch) => updateTicket(index, patch)}
              onRemove={() => removeTicket(index)}
            />
          ))}
        </EditorCard>
      )}
    </>
  );
}

/**
 * The ticket types on the New event steps: each a row (name, quantity, price) that opens its fields, and the dashed
 * buttons that add one. `openTickets`: the ones open for editing (one with an error is open anyway).
 */
export function TicketTypesStepCard({
  ticketingMode,
  ticketTypes,
  setTicketTypes,
  newTicketFeePolicy,
  errors,
  groupsEnabled,
  reservedSeating,
  addGroupTicket,
  payoutsNeeded,
  isAdmin,
  savedRecord,
  initial,
  feesDiffer,
  updateTicket,
  removeTicket,
  openTickets,
  setOpenTickets,
}: TicketTypesCardProps & {
  openTickets: ReadonlySet<string>;
  setOpenTickets: Dispatch<SetStateAction<ReadonlySet<string>>>;
}) {
  return ticketingMode === "sheltuh" && (
    <EditorCard title="Ticket types" helper="Buyers pick from these. You can add more later.">
      {payoutsNeeded && <PayoutsNeededNotice />}
      {errors.ticketTypes && (
        <p id="ticketTypes-error" className="text-sm leading-[1.3] text-foreground">
          {errors.ticketTypes}
        </p>
      )}
      <ul className="flex flex-col gap-4">
        {ticketTypes.map((ticket, index) => {
          const ticketErrors = Object.keys(errors).some((key) => key.startsWith(`ticket-${index}-`));
          const open = openTickets.has(ticket.id) || ticketErrors;
          const waits = index > 0 && ticket.opensAfterPrevious;
          const fieldsId = `ticket-${index}-fields`;
          return (
            <li key={ticket.id} data-ticket-row={index} className="flex flex-col gap-4 rounded-control border border-surface-border p-4">
              <div className="flex items-center gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-sm leading-[1.3] font-medium tracking-[-0.0075em] break-words text-foreground">
                    {ticket.name.trim() || `Ticket ${index + 1}`}
                  </p>
                  <p className="font-mono text-sm leading-[1.3] text-muted">
                    {ticket.quantityAvailable} tickets ·{" "}
                    {waits ? `On sale when ${ticketTypes[index - 1]?.name.trim() || "the one above"} sells out` : "On sale now"}
                  </p>
                </div>
                <p className="shrink-0 text-xl leading-[1.2] font-bold tracking-[-0.0075em] text-foreground">
                  {ticket.priceCents > 0 ? formatAud(ticket.priceCents) : "Free"}
                </p>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={fieldsId}
                  aria-label={`${open ? "Done editing" : "Edit"} ${ticket.name.trim() || `ticket ${index + 1}`}`}
                  onClick={() =>
                    setOpenTickets((prev) => {
                      const next = new Set(prev);
                      if (next.has(ticket.id)) next.delete(ticket.id);
                      else next.add(ticket.id);
                      return next;
                    })
                  }
                  className="-my-3 inline-flex min-h-11 shrink-0 items-center text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground underline underline-offset-4"
                >
                  {open ? "Done" : "Edit"}
                </button>
              </div>
              <div id={fieldsId} hidden={!open}>
                <TicketTypeFields
                  ticket={ticket}
                  index={index}
                  count={ticketTypes.length}
                  isAdmin={isAdmin}
                  errors={errors}
                  groups={{
                    enabled: groupsEnabled,
                    reservedSeating,
                    sold: (savedRecord ?? initial)?.ticketsSold?.[ticket.id] ?? 0,
                  }}
                  feeChoice={feesDiffer}
                  onChange={(patch) => updateTicket(index, patch)}
                  onRemove={() => removeTicket(index)}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <button
        id="add-ticket-type"
        type="button"
        // A ticket added after another waits for the one above to sell out by default
        // (owner decision, Nov 2026: releases); one untick sells them side by side.
        onClick={() => {
          const added = newTicketType(newTicketFeePolicy());
          setOpenTickets((prev) => new Set(prev).add(added.id));
          setTicketTypes((prev) => [...prev, { ...added, opensAfterPrevious: prev.length > 0 }]);
        }}
        aria-describedby={errors.ticketTypes ? errorId("ticketTypes") : undefined}
        className="flex min-h-13 w-full items-center gap-2 rounded-control border border-dashed border-foreground px-4 text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground hover:bg-surface"
      >
        <span aria-hidden="true" className="text-base">
          +
        </span>
        Add ticket type
      </button>
      {/* Group tickets (NEXT_PUBLIC_GROUP_TICKETS): beside it, not in a sub-setting. Not with a seat map. */}
      {groupsEnabled && !reservedSeating && (
        <button
          id="add-group-ticket"
          type="button"
          onClick={addGroupTicket}
          className="flex min-h-13 w-full items-center gap-2 rounded-control border border-dashed border-foreground px-4 text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground hover:bg-surface"
        >
          <span aria-hidden="true" className="text-base">
            +
          </span>
          Add a group ticket
        </button>
      )}
    </EditorCard>
  );
}
