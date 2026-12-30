import { FieldRow } from "@/components/dashboard/editor/manage/ManageParts";
import { CalendarIcon, HostIcon, PinIcon, TicketIcon, UsersIcon } from "@/components/dashboard/ui/icons";
import type { ManagePanel } from "@/components/dashboard/editor/editor-types";

/**
 * The field rows (frames: "Field · calendar" to "Field · host"): each opens its editor while the event can be
 * edited. Once it's live only the tickets can change (more released, the order they open in): those rows open that.
 */
export function ManageFieldRows({
  editable,
  setPanel,
  published,
  external,
  rowWhen,
  flagMissing,
  rowVenue,
  venueMissingAddress,
  rowCapacity,
  rowTickets,
  organiserName,
}: {
  editable: boolean;
  setPanel: (panel: ManagePanel) => void;
  published: boolean;
  external: boolean;
  rowWhen: string;
  /** Sheltüh asked for changes: the rows still missing what publishing needs are flagged. */
  flagMissing: boolean;
  rowVenue: string;
  venueMissingAddress: boolean;
  rowCapacity: string | null;
  rowTickets: string | null;
  organiserName: string;
}) {
  const open = (name: ManagePanel) => (editable ? () => setPanel(name) : undefined);
  const liveTickets = !editable && published && !external ? () => setPanel("live-tickets") : undefined;
  // Live, the date and the venue can't change here: their rows say who can change them.
  const liveDetails = !editable && published ? () => setPanel("live-details") : undefined;
  const ticketsPanel = editable ? "panel-tickets" : "panel-live-tickets";
  return (
    <>
      <FieldRow
        icon={<CalendarIcon />}
        name="Date and time"
        mono
        placeholder={!rowWhen}
        flagged={flagMissing && !rowWhen}
        onOpen={open("when") ?? liveDetails}
        controls={editable ? "panel-when" : "panel-live-details"}
      >
        {rowWhen || "Add date and time"}
      </FieldRow>
      <FieldRow
        icon={<PinIcon />}
        name="Venue"
        mono
        placeholder={!rowVenue || (flagMissing && venueMissingAddress)}
        flagged={flagMissing && (!rowVenue || venueMissingAddress)}
        onOpen={open("venue") ?? liveDetails}
        controls={editable ? "panel-venue" : "panel-live-details"}
      >
        {flagMissing && venueMissingAddress ? "Add the venue address" : rowVenue || "Add a venue"}
      </FieldRow>
      {!external && (
        <FieldRow
          icon={<UsersIcon />}
          name="Capacity"
          placeholder={!rowCapacity}
          onOpen={open("tickets") ?? liveTickets}
          controls={ticketsPanel}
        >
          {rowCapacity ?? "Set capacity"}
        </FieldRow>
      )}
      <FieldRow
        icon={<TicketIcon />}
        name="Tickets"
        placeholder={!rowTickets}
        flagged={flagMissing && !rowTickets}
        onOpen={open("tickets") ?? liveTickets}
        controls={ticketsPanel}
      >
        {rowTickets ?? "Add tickets"}
      </FieldRow>
      {/* Who's hosting is the organiser's public profile: it's changed there. */}
      <FieldRow icon={<HostIcon />} name="Host" href="/dashboard/profile">
        Hosted by {organiserName}
      </FieldRow>
    </>
  );
}
