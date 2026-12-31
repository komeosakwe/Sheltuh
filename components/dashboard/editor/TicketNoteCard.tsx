import EditorCard from "@/components/dashboard/editor/EditorCard";
import { TICKET_NOTE_LABEL, TICKET_NOTE_MAX_LENGTH, ticketNoteLength } from "@/lib/ticket-note";
import { type TicketingMode } from "@/lib/ticketing";
import { FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";
import { errorId, TICKET_NOTE_HINT_ID, TICKET_NOTE_NEAR_LIMIT } from "@/components/dashboard/editor/editor-ids";
import { fieldError as fieldErrorOf } from "@/components/dashboard/editor/field-errors";

/** The line on every ticket (Sheltüh-ticketed events only), with its counter. Sent cleaned; blank clears it. */
export function TicketNoteCard({
  ticketingMode,
  ticketNote,
  setTicketNote,
  errors,
  clearErrors,
}: {
  ticketingMode: TicketingMode;
  ticketNote: string;
  setTicketNote: (note: string) => void;
  errors: Record<string, string>;
  clearErrors: (...keys: string[]) => void;
}) {
  const fieldError = (name: string) => fieldErrorOf(errors, name);
  // Its length as the limit counts it, for the counter under it.
  const ticketNoteUsed = ticketNoteLength(ticketNote);
  const ticketNoteLeft = TICKET_NOTE_MAX_LENGTH - ticketNoteUsed;
  return (
    <>
      {ticketingMode === "sheltuh" && (
        <EditorCard title="On the ticket">
          <div className="flex flex-col gap-2">
            <label htmlFor="ticketNote" className={FORM_LABEL}>
              {TICKET_NOTE_LABEL} (optional)
            </label>
            <input
              id="ticketNote"
              type="text"
              value={ticketNote}
              // No native maxLength: it counts UTF-16 units, so an emoji would take two of the limit's code
              // points. The limit is checked on save (validateTicketNote, by code point after NFC, as the API).
              autoComplete="off"
              aria-invalid={errors.ticketNote ? true : undefined}
              aria-describedby={errors.ticketNote ? `${TICKET_NOTE_HINT_ID} ${errorId("ticketNote")}` : TICKET_NOTE_HINT_ID}
              onChange={(e) => {
                setTicketNote(e.target.value);
                clearErrors("ticketNote");
              }}
              className={FORM_INPUT}
            />
            <div className="flex items-start justify-between gap-3">
              <p id={TICKET_NOTE_HINT_ID} className="text-xs leading-4 text-muted">
                Only people with tickets see it. For example: Phones stay in the pouch.
              </p>
              {/* The count as the limit counts it (cleaned, by code point). Read only near the limit. */}
              <p
                data-ticket-note-count=""
                className={`shrink-0 text-xs leading-4 tabular-nums ${ticketNoteLeft < 0 ? "text-danger" : "text-muted"}`}
              >
                <span aria-hidden="true">
                  {ticketNoteUsed}/{TICKET_NOTE_MAX_LENGTH}
                </span>
                <span className="sr-only">
                  {ticketNoteUsed} of {TICKET_NOTE_MAX_LENGTH} characters
                </span>
              </p>
            </div>
            <p aria-live="polite" className="sr-only">
              {ticketNoteLeft < 0
                ? `${-ticketNoteLeft} ${-ticketNoteLeft === 1 ? "character" : "characters"} too many`
                : ticketNoteLeft <= TICKET_NOTE_NEAR_LIMIT
                  ? `${ticketNoteLeft} ${ticketNoteLeft === 1 ? "character" : "characters"} left`
                  : ""}
            </p>
            {fieldError("ticketNote")}
          </div>
        </EditorCard>
      )}
    </>
  );
}
