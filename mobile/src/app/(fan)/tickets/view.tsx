import { TicketScreen } from "~/fan/tickets/TicketScreen";

/** A ticket (docs/design/app-fan-b4.md §6.8). No params: the chosen ticket is held in memory (src/fan/tickets/tickets-store.ts). */
export default function TicketRoute() {
  return <TicketScreen />;
}
