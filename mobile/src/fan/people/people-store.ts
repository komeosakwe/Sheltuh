import type { MemberTarget } from "~/api/people";

/** A member: chosen on a profile or a Who's going list. */
export interface MemberSubject {
  target: MemberTarget;
  name: string;
}
/** An event: from its page or a ticket, whose event may not have been read (its slug finds it then). */
export interface EventSubject {
  event: { eventId?: string; slug: string; title: string };
}
/** A message in an event's chat, and the name of who sent it (src/fan/chat). */
export interface ChatMessageSubject {
  chatMessage: { messageId: string; name: string };
}
/** A photo in an event's album, and the name of who added it (src/fan/album). */
export interface AlbumPhotoSubject {
  /** `hostView`: the host reporting one in their own event's album (a photo hidden by the report stays in their view, marked). */
  /**
   * `blockable`: who added it (their chatMemberId), when the done step may offer to block them: never the host's own
   * photos, yours, or for the host.
   */
  albumPhoto: { eventId: string; photoId: string; name: string; hostView?: boolean; blockable?: string };
}
/** Who or what a report is about, for the report page: in memory only, never route params. */
export type ReportSubject = MemberSubject | EventSubject | ChatMessageSubject | AlbumPhotoSubject;

let subject: ReportSubject | null = null;

export const peopleStore = {
  reportOn(next: ReportSubject): void {
    subject = next;
  },
  subject: (): ReportSubject | null => subject,
};
