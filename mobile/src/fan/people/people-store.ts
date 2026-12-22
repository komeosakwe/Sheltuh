import type { MemberTarget } from "~/api/people";

/**
 * Who a report is about, chosen on a profile or a Who's going list, for the report page (in memory only, never route
 * params), and a count of the blocks made, so a list behind a profile reads itself again once someone's blocked.
 */
export interface ReportSubject {
  target: MemberTarget;
  name: string;
}

let subject: ReportSubject | null = null;
let blocks = 0;

export const peopleStore = {
  reportOn(next: ReportSubject): void {
    subject = next;
  },
  subject: (): ReportSubject | null => subject,
  blocked(): void {
    blocks += 1;
  },
  blocks: (): number => blocks,
};
