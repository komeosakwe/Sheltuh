import type { EventChatMessage, PendingMessage } from "~/shared";
import type { IconName } from "~/ui/Icon";
import { COPY_TEXT, DELETE_MESSAGE, EDIT, HIDE_MESSAGE, REPORT_MESSAGE, TRY_AGAIN, UNHIDE_MESSAGE } from "./chat-words";

export type MessageActionId = "copy" | "report" | "block" | "hide" | "unhide" | "timeOut" | "delete" | "retry" | "edit" | "discard";

export interface MessageAction {
  id: MessageActionId;
  label: string;
  icon: IconName;
  /** Said and drawn in `danger` (Delete). */
  danger?: boolean;
}

/**
 * A message's menu, in order (docs/design/event-chat.md §5.8), the same rows as its screen-reader actions (§7):
 * others' get Copy, Report and Block (the host's own message, no Block); your own, Copy and Delete. The host moderates
 * their own chat with Hide and Time out (and Unhide on one they've hidden), never Block: it would hide nothing from
 * them here, as on the web.
 */
export function messageActions(message: EventChatMessage, viewerIsHost: boolean): MessageAction[] {
  const name = message.sender.displayName;
  if (message.fromYou) {
    return [
      { id: "copy", label: COPY_TEXT, icon: "copy" },
      { id: "delete", label: DELETE_MESSAGE, icon: "trash", danger: true },
    ];
  }
  const timeOut: MessageAction = { id: "timeOut", label: `Time out ${name}`, icon: "recent" };
  if (viewerIsHost && message.hidden) return [{ id: "unhide", label: UNHIDE_MESSAGE, icon: "eye" }, timeOut];
  const report: MessageAction = { id: "report", label: REPORT_MESSAGE, icon: "flag" };
  const block: MessageAction = { id: "block", label: `Block ${name}`, icon: "block" };
  const copy: MessageAction = { id: "copy", label: COPY_TEXT, icon: "copy" };
  if (message.sender.isHost) return [copy, report];
  if (viewerIsHost) return [copy, { id: "hide", label: HIDE_MESSAGE, icon: "hide" }, timeOut, report];
  return [copy, report, block];
}

/** An unsent message's: Try again (failed), Edit (failed or refused), and Delete. */
export function pendingActions(pending: PendingMessage): MessageAction[] {
  const discard: MessageAction = { id: "discard", label: DELETE_MESSAGE, icon: "trash", danger: true };
  if (pending.status === "failed") return [{ id: "retry", label: TRY_AGAIN, icon: "refund" }, { id: "edit", label: EDIT, icon: "edit" }, discard];
  if (pending.status === "refused") return [{ id: "edit", label: EDIT, icon: "edit" }, discard];
  return [discard];
}
