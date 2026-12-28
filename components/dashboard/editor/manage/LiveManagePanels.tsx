import { type ReactNode } from "react";
import { type GetToken } from "@/lib/api/client";
import { SUPPORT_EMAIL } from "@/lib/contact";
import MessageHoldersPanel from "@/components/dashboard/MessageHoldersPanel";
import ReleaseTicketsPanel from "@/components/dashboard/ReleaseTicketsPanel";
import TicketLockPanel from "@/components/dashboard/TicketLockPanel";
import EditorPanel from "@/components/dashboard/editor/manage/EditorPanel";
import { BODY_S_STRONG } from "@/components/dashboard/editor/manage/ManageParts";
import type { EventRecord } from "@/lib/api/types";
import type { ManagePanel } from "@/components/dashboard/editor/editor-types";

/**
 * A live event's panels: its tickets (more released, the order they open in), why its date and venue can't change
 * here, and messaging its ticket holders. `ticketNote`: the line on the ticket, while it can still change (a live
 * event that can be edited).
 */
export function LiveManagePanels({
  ticketNote,
  published,
  current,
  panel,
  closePanel,
  getToken,
  catchUpAfterTicketChange,
  rowWhen,
  rowVenue,
}: {
  ticketNote: ReactNode;
  published: boolean;
  current: EventRecord | undefined;
  panel: ManagePanel | null;
  closePanel: (name: ManagePanel) => () => void;
  getToken: GetToken;
  catchUpAfterTicketChange: () => Promise<void>;
  rowWhen: string;
  rowVenue: string;
}) {
  if (!published || !current) return null;
  return (
    <>
      {/* A live event's tickets: more released, and the order they open in (the rows open it). */}
      <EditorPanel
        name="live-tickets"
        open={panel === "live-tickets"}
        onClose={closePanel("live-tickets")}
        title="Tickets"
        subtitle="Release more, or change the order they go on sale."
        note={null}
      >
        <ReleaseTicketsPanel event={current} getToken={getToken} onChanged={() => void catchUpAfterTicketChange()} />
        <TicketLockPanel event={current} getToken={getToken} onChanged={() => void catchUpAfterTicketChange()} />
        {ticketNote}
      </EditorPanel>
      <EditorPanel
        name="live-details"
        open={panel === "live-details"}
        onClose={closePanel("live-details")}
        title="Date and venue"
        note={null}
      >
        <dl className="flex flex-col gap-4 text-foreground">
          <div className="flex flex-col gap-2">
            <dt className={BODY_S_STRONG}>Date and time</dt>
            <dd className="font-mono text-sm">{rowWhen || "Not set"}</dd>
          </div>
          <div className="flex flex-col gap-2">
            <dt className={BODY_S_STRONG}>Venue</dt>
            <dd className="font-mono text-sm">{rowVenue || "Not set"}</dd>
          </div>
        </dl>
        <p className="body-s text-muted">
          A live event&rsquo;s date, time and venue can&rsquo;t be changed here, as buyers have tickets for them. To change
          them, email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="text-foreground underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </EditorPanel>
      <EditorPanel
        name="message"
        open={panel === "message"}
        onClose={closePanel("message")}
        title="Message ticket holders"
        note={null}
      >
        <MessageHoldersPanel event={current} getToken={getToken} />
      </EditorPanel>
    </>
  );
}
