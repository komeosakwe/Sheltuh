import { useLayoutEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View, type HostInstance, type TextInstance } from "react-native";
import { formatDayTime, formatEventTime, type CheckInOutcome } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { DoorIcon } from "./DoorIcon";
import type { DoorEntry } from "./offline/store";

/** What Sheltüh said at sync, in the door's words (the web's Recent-scans labels). */
const ANSWER: Record<CheckInOutcome, string> = {
  admitted: "Checked in",
  already_checked_in: "Already checked in",
  not_admissible: "Void: its order was refunded or isn’t paid",
  other_event: "Wrong event",
  transferred: "Sent to someone else",
  invalid: "Not a valid ticket",
};

/** Why a let-in couldn't sync, by HTTP status. */
function failedWords(status: number | undefined): string {
  switch (status) {
    case 404:
      return "Couldn’t sync: this account can’t check people in for this event any more";
    case 403:
      return "Couldn’t sync: this account isn’t an approved organiser";
    case 409:
      return "Couldn’t sync: Sheltüh refused the scan as sent";
    default:
      return "Couldn’t sync";
  }
}

/** One let-in's line: what Sheltüh answered (or why it couldn't), the ticket and the time it was let in. */
export function reviewLines(entry: DoorEntry, timeZone: string, now: Date): { title: string; detail: string } {
  const { payload } = entry;
  const answer = payload.answer;
  let title: string;
  if (entry.state === "failed") title = failedWords(payload.failedStatus);
  else if (answer && answer.outcome in ANSWER) title = ANSWER[answer.outcome as CheckInOutcome];
  else title = "An answer this app doesn’t recognise";
  if (answer?.outcome === "other_event" && answer.otherEventTitle) title = `${title}: ${answer.otherEventTitle}`;
  if (answer?.outcome === "already_checked_in" && answer.checkedInAt) {
    title = `${title} at ${formatEventTime(answer.checkedInAt, timeZone)}`;
  }
  const letInAt = formatDayTime(new Date(payload.at).toISOString(), now, timeZone);
  const detail = [answer?.ticketTypeName ?? payload.ticketTypeName, `Code ends ${payload.last4}`, `Let in offline ${letInAt}`]
    .filter(Boolean)
    .join(" · ");
  return { title, detail };
}

/**
 * Where focus goes after a row is marked reviewed, from the rows still shown: the nearest remaining row after it,
 * else before it, else any row still shown, else the empty list's words. Worked out when focus moves, not at the
 * tap, because another row's save can finish first and take the row that was next.
 */
export function focusTarget<T>(
  rows: readonly { id: number }[],
  after: readonly number[],
  before: readonly number[],
  buttons: ReadonlyMap<number, T>,
  empty: T | null,
): T | null {
  if (rows.length === 0) return empty;
  const remaining = new Set(rows.map((r) => r.id));
  const id = after.find((i) => remaining.has(i)) ?? before.find((i) => remaining.has(i)) ?? rows[0].id;
  return buttons.get(id) ?? null;
}

/** The question before Mark reviewed: the row leaves the list for good. */
export function markReviewedPrompt(last4: string): { title: string; message: string; confirm: string } {
  return {
    title: "Mark reviewed?",
    message: `Code ends ${last4} comes off this list on this phone, and you can’t put it back. Check with the ticket holder first.`,
    confirm: "Mark reviewed",
  };
}

/**
 * Let-ins this phone made offline that Sheltüh didn't confirm at sync (the native app plan §2.1.4): refused (a
 * copied ticket let in twice is one of these), an answer this build doesn't know, or couldn't sync. Each shows
 * the last 4 characters, the ticket type, Sheltüh's answer and when it was let in, until marked reviewed (after
 * a confirm). The marked row goes, so VoiceOver's focus moves to the next row's Mark reviewed (or the one before,
 * or the empty list's words).
 */
export function NeedsReview({
  entries,
  timeZone,
  onReviewed,
}: {
  entries: DoorEntry[];
  timeZone: string;
  onReviewed: (id: number) => Promise<void>;
}) {
  const palette = usePalette();
  const [problem, setProblem] = useState<string | null>(null);
  // Each row's Mark reviewed, by id, and the empty list's words: where focus goes after a row is marked.
  const buttons = useRef(new Map<number, HostInstance>());
  const emptyRef = useRef<TextInstance>(null);
  // One question at a time: a second tap before the first alert shows doesn't open another.
  const asking = useRef(false);
  // The rows as last drawn: focus is worked out from these when it moves, since saves can finish in any order.
  const shown = useRef(entries);
  useLayoutEffect(() => {
    shown.current = entries;
  }, [entries]);
  if (entries.length === 0) {
    return (
      <AppText ref={emptyRef} tone="muted" accessibilityLiveRegion="polite">
        Nothing to review. Let-ins Sheltüh refuses when this phone syncs show here.
      </AppText>
    );
  }
  const now = new Date();
  function markReviewed(entry: DoorEntry) {
    if (asking.current) return;
    asking.current = true;
    const answered = () => {
      asking.current = false;
    };
    const last4 = entry.payload.last4;
    const words = markReviewedPrompt(last4);
    // The rows around this one now, nearest first: after it, then before it.
    const index = entries.findIndex((e) => e.id === entry.id);
    const after = entries.slice(index + 1).map((e) => e.id);
    const before = entries.slice(0, Math.max(index, 0)).map((e) => e.id).reverse();
    Alert.alert(
      words.title,
      words.message,
      [
        { text: "Cancel", style: "cancel", onPress: answered },
        {
          text: words.confirm,
          onPress: () => {
            answered();
            void onReviewed(entry.id).then(
              () => {
                setProblem(null);
                // Read when focus moves (a frame on), once the list has redrawn without the row.
                const target = {
                  get current(): HostInstance | null {
                    return focusTarget(shown.current, after, before, buttons.current, emptyRef.current);
                  },
                };
                focusOn(target, () => announceQueued(`Marked reviewed. Code ends ${last4}.`));
              },
              () => setProblem("Couldn’t save that on this phone. Try again."),
            );
          },
        },
      ],
      // Android's Back (or a tap outside) dismisses it as Cancel.
      { cancelable: true, onDismiss: answered },
    );
  }
  return (
    <View style={styles.list} accessibilityRole="list">
      {problem ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {problem}
        </AppText>
      ) : null}
      {entries.map((entry) => {
        const { title, detail } = reviewLines(entry, timeZone, now);
        return (
          <View key={entry.id} style={[styles.row, { borderBottomColor: palette.surfaceBorder }]}>
            <DoorIcon name="alert" size={20} color={palette.danger} />
            <View style={styles.text}>
              <View accessible accessibilityLabel={`${title}. ${detail}`}>
                <AppText variant="label">{title}</AppText>
                <AppText variant="bodyS" tone="muted">
                  {detail}
                </AppText>
              </View>
              <View style={styles.action}>
                <Button
                  ref={(node) => {
                    if (node) buttons.current.set(entry.id, node);
                    else buttons.current.delete(entry.id);
                  }}
                  label="Mark reviewed"
                  variant="outline"
                  accessibilityLabel={`Mark reviewed, code ends ${entry.payload.last4}`}
                  onPress={() => markReviewed(entry)}
                />
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { rowGap: space(0.5) },
  row: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(1.5), borderBottomWidth: 1 },
  text: { flex: 1, rowGap: space(1) },
  action: { alignSelf: "flex-start" },
});
