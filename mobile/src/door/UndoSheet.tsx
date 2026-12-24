import { useState } from "react";
import { AccessibilityInfo, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { eventZone, undoAbout, type UndoTarget } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { KEYBOARD_DISMISS_MODE } from "~/ui/Screen";
import { TextField } from "~/ui/TextField";
import { MAX_UNDO_REASON_LENGTH, MIN_UNDO_REASON_LENGTH, reasonError, type UndoOutcome } from "./undo-reason";

const SUGGESTIONS = ["Scanned by mistake", "Wrong ticket scanned", "Letting them back in"];

/** Behind the sheet: the web dialog's backdrop (black at 80%, `backdrop:bg-black/80`). */
const SCRIM = "rgba(0, 0, 0, 0.8)";

/**
 * Undoing a check-in (the web's UndoCheckInDialog, docs/design/check-in.md §5.A10): a bottom sheet with a reason
 * of 3–200 characters (code points, as the API counts), three suggestions, and the API's answer in words. No
 * animation. The form starts fresh each time it opens.
 */
export function UndoSheet({
  target,
  timeZone,
  onClose,
  onSubmit,
  onSignIn,
}: {
  /** The admission to undo; null when closed. */
  target: UndoTarget | null;
  timeZone?: string;
  onClose: () => void;
  onSubmit: (target: UndoTarget, reason: string) => Promise<UndoOutcome>;
  onSignIn: () => void;
}) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  // While an undo is out, the sheet stays: the scrim and Android's back button wait for the answer.
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Modal visible={target !== null} transparent animationType="none" onRequestClose={close} statusBarTranslucent>
      {/* The sheet rises with the keyboard on both platforms: Android's modal window is edge to edge too, so it no
          longer shrinks for the keyboard by itself. */}
      <KeyboardAvoidingView style={styles.scrim} behavior="padding">
        <Pressable style={styles.dismiss} accessibilityRole="button" accessibilityLabel="Keep it" disabled={busy} onPress={close} />
        <View
          style={[styles.sheet, { backgroundColor: palette.background, borderTopColor: palette.foreground, paddingBottom: insets.bottom + space(2) }]}
          accessibilityViewIsModal
        >
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode={KEYBOARD_DISMISS_MODE} contentContainerStyle={styles.content}>
            {target ? (
              <UndoForm
                key={target.checkInId}
                target={target}
                timeZone={timeZone}
                busy={busy}
                setBusy={setBusy}
                onClose={close}
                onSubmit={onSubmit}
                onSignIn={onSignIn}
              />
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function UndoForm({
  target,
  timeZone,
  busy,
  setBusy,
  onClose,
  onSubmit,
  onSignIn,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  target: UndoTarget;
  timeZone?: string;
  onClose: () => void;
  onSubmit: (target: UndoTarget, reason: string) => Promise<UndoOutcome>;
  onSignIn: () => void;
}) {
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; signIn: boolean } | null>(null);

  async function submit() {
    if (busy) return;
    setNotice(null);
    const trimmed = reason.trim();
    const problem = reasonError(trimmed);
    if (problem) {
      setFieldError(problem);
      AccessibilityInfo.announceForAccessibility(problem);
      return;
    }
    setFieldError(null);
    setBusy(true);
    const outcome = await onSubmit(target, trimmed);
    setBusy(false);
    if (outcome.ok) return; // The sheet closes.
    if ("fieldError" in outcome) {
      setFieldError(outcome.fieldError);
      AccessibilityInfo.announceForAccessibility(outcome.fieldError);
    } else {
      setNotice({ text: outcome.notice, signIn: outcome.signIn === true });
      AccessibilityInfo.announceForAccessibility(outcome.notice);
    }
  }

  return (
    <View style={styles.form}>
      <AppText variant="heading" accessibilityRole="header">
        Undo this check-in?
      </AppText>
      <AppText variant="bodyS">{`${undoAbout(target, eventZone(timeZone))}. They’ll count as not checked in, and the ticket can be scanned again.`}</AppText>
      <TextField
        label="Reason"
        value={reason}
        onChangeText={(text) => {
          setReason(text);
          if (fieldError) setFieldError(null);
        }}
        error={fieldError ?? undefined}
        help={`Kept in the check-in log. ${MIN_UNDO_REASON_LENGTH} to ${MAX_UNDO_REASON_LENGTH} characters.`}
        // UTF-16 units: twice the limit never cuts off a reason the server would take; submit counts code points.
        maxLength={MAX_UNDO_REASON_LENGTH * 2}
        autoComplete="off"
        returnKeyType="done"
        // Done puts the keyboard away, so the answer (or the reason's error) shows, then sends.
        submitBehavior="blurAndSubmit"
        onSubmitEditing={() => void submit()}
      />
      <View style={styles.suggestions}>
        {SUGGESTIONS.map((suggestion) => (
          <Button
            key={suggestion}
            label={suggestion}
            variant="outline"
            hint="Fills in the reason"
            onPress={() => {
              setReason(suggestion);
              setFieldError(null);
              // The field changes out of VoiceOver's sight: said, so it's not a silent tap.
              announceQueued(`Reason: ${suggestion}`);
            }}
          />
        ))}
      </View>
      {notice ? (
        <View style={styles.notice} accessibilityRole="alert">
          <AppText variant="bodyS" tone="danger">
            {notice.text}
          </AppText>
          {notice.signIn ? <Button label="Check again" variant="solid" onPress={onSignIn} /> : null}
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button label="Undo check-in" busyLabel="Undoing…" busy={busy} variant="solid" onPress={() => void submit()} />
        <Button label="Keep it" variant="outline" disabled={busy} onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: SCRIM, justifyContent: "flex-end" },
  dismiss: { flex: 1 },
  sheet: { borderTopWidth: 1, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, maxHeight: "90%" },
  content: { padding: space(2.5) },
  form: { rowGap: space(2) },
  suggestions: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  notice: { rowGap: space(1) },
  actions: { rowGap: space(1.5) },
});
