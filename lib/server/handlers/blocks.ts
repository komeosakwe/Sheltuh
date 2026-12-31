import { requireCaller } from "../auth";
import { isChatMemberBlock, parseChatMemberBlock, requireEventChatTables } from "../event-chat";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { parseTarget } from "../message-input";
import { decodeCursor, isUuid, parseLimit, toPage } from "../pagination";
import { toBlock } from "../records";
import type { Handler } from "../route";
import { fail } from "../validation";

/**
 * Blocks (docs/architecture.md, "Messages"). Silent: the blocked member isn't
 * told. While either blocks the other, their conversation is hidden from both
 * and neither can message the other, and each is left out of the other's
 * Who's Going list. Keyed on the accounts, so deleting and recreating a
 * profile doesn't lift one. The caller only ever sees their own blocks, each
 * with the blocked member's display name as it was when they blocked them.
 */

/** Blocks per member per window: far more than anyone needs, too few to probe handles with. */
export const BLOCK_RATE_LIMIT = { hits: 30, window: "24 hours" } as const;

const NOT_FOUND = "Member not found.";

/** The snapshot taken at block time: never the live profile, which would reveal renames and deletions. */
const BLOCK_COLUMNS = `b.id, b.created_at, b.blocked_display_name as display_name`;

/** GET /api/blocks?cursor — the caller's blocks, newest first. */
export const listBlocks: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  const rows = await db.query(
    `select ${BLOCK_COLUMNS} from public.user_blocks b where b.blocker_id = $1
      order by b.created_at desc, b.id limit $2 offset $3`,
    [caller.userId, limit + 1, offset],
  );
  return okPrivate(toPage(rows.map(toBlock), offset, limit));
};

/**
 * POST /api/blocks {conversationId} | {attendeeId} | {profileId} | {chatMemberId} — blocks the
 * other member of a conversation the caller can currently see (or a request
 * they declined), the member behind an attendeeId on a Who's Going list they
 * may currently view, or the member behind a profile they may currently see
 * (private.member_profile_visible; a verified email too). Anything else is a
 * 404, including a member already blocked either way (they're hidden from
 * the caller already), so blocking can't be used to tell whether two
 * attendeeIds are the same person. Always 201 with the block when it
 * succeeds, including when the caller already had it (e.g. a double submit).
 * Rate-limited (429). Signed in is enough: protecting yourself is never gated
 * on verification (except by profileId, which only verified members see).
 * By chatMemberId: a sender in an event chat both are (or were) in; the same
 * 404 rules; never that chat's host (400 `cannot_block_host`: the host sees
 * everyone in their event's chat, so it wouldn't hide the blocker from them);
 * 503 `event_chat_unavailable` before its migration.
 * Atomic in private.create_block / private.create_block_by_profile /
 * private.create_block_by_chat_member.
 */
export const createBlock: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const body = await readJson(req);
  type BlockRow = {
    result: string;
    block_id: string | null;
    block_name: string | null;
    block_created_at: string | Date | null;
  };
  let row: BlockRow;
  if (isChatMemberBlock(body)) {
    // From an event chat both are in (docs/architecture.md, "Event chat").
    const chatMemberId = parseChatMemberBlock(body, NOT_FOUND);
    await requireEventChatTables(db);
    [row] = await db.query<BlockRow>(`select * from private.create_block_by_chat_member($1, $2, $3, $4::interval)`, [
      caller.userId,
      chatMemberId,
      BLOCK_RATE_LIMIT.hits,
      BLOCK_RATE_LIMIT.window,
    ]);
  } else {
    const errors: Record<string, string> = {};
    const target = parseTarget(body, NOT_FOUND, errors);
    if (Object.keys(errors).length > 0) fail(errors);
    if (target.profileId) {
      // Only a verified member can see profiles; anyone else can't block from one.
      if (!caller.emailVerified) throw new HttpError(404, NOT_FOUND);
      [row] = await db.query<BlockRow>(`select * from private.create_block_by_profile($1, $2, $3, $4::interval)`, [
        caller.userId,
        target.profileId,
        BLOCK_RATE_LIMIT.hits,
        BLOCK_RATE_LIMIT.window,
      ]);
    } else {
      [row] = await db.query<BlockRow>(`select * from private.create_block($1, $2, $3, $4, $5::interval)`, [
        caller.userId,
        target.conversationId ?? null,
        target.attendeeId ?? null,
        BLOCK_RATE_LIMIT.hits,
        BLOCK_RATE_LIMIT.window,
      ]);
    }
  }
  switch (row.result) {
    case "blocked":
      return createdPrivate(
        toBlock({ id: row.block_id, display_name: row.block_name, created_at: row.block_created_at }),
      );
    case "not_found":
      throw new HttpError(404, NOT_FOUND);
    case "self":
      throw new HttpError(400, "You can't block yourself.");
    case "host":
      throw new HttpError(
        400,
        "You can't block the host in their event's chat. Report a message, or leave the chat.",
        undefined,
        { code: "cannot_block_host" },
      );
    case "rate_limited":
      throw tooManyRequests(
        "You've blocked a lot of members today. Try again tomorrow, or email support@sheltuh.com.au if someone is bothering you.",
        windowSeconds(BLOCK_RATE_LIMIT.window),
      );
    default:
      throw new Error(`Unexpected create_block result: ${row.result}`);
  }
};

/** DELETE /api/blocks/[blockId] — unblocks. Idempotent; someone else's block id is a no-op too. */
export const deleteBlock: Handler<{ blockId: string }> = async (req, { blockId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  if (isUuid(blockId)) {
    await db.query(`delete from public.user_blocks where id = $1 and blocker_id = $2`, [blockId, caller.userId]);
  }
  return noContentPrivate();
};
