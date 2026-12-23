import type { MemberTarget } from "~/api/people";

/**
 * Who a report is about, chosen on a profile or a Who's going list, for the report page: in memory only, never route
 * params.
 */
export interface ReportSubject {
  target: MemberTarget;
  name: string;
}

let subject: ReportSubject | null = null;

export const peopleStore = {
  reportOn(next: ReportSubject): void {
    subject = next;
  },
  subject: (): ReportSubject | null => subject,
};
