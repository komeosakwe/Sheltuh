import { useRef, useState, type RefObject } from "react";
import { AccessibilityInfo, StyleSheet, View, type TextInputInstance } from "react-native";
import { normaliseTypedCode } from "~/shared";
import { space } from "~/theme/tokens";
import { Button } from "~/ui/Button";
import { TextField } from "~/ui/TextField";
import type { ManualOutcome } from "./scan-machine";

export const NOT_A_CODE = "That’s not a ticket code. Codes have 8 letters and numbers, like 7KQM-2HXD.";

/**
 * Typing a code (docs/design/check-in.md §5.A6): always on the screen, so it works with the camera off, denied or
 * failing. lib/check-in/manual-code.ts makes it canonical; anything else isn't sent. The field clears after a
 * server answer and keeps the code otherwise, so checking it again retries the same scan. No placeholder: the
 * hint shows the format, and a code-shaped placeholder can pass for a code already typed.
 */
export function ManualEntry({
  busy,
  notReady = false,
  onSubmit,
  inputRef,
}: {
  busy: boolean;
  /** The door isn't ready yet (its offline guard is loading): nothing is checked until it is. */
  notReady?: boolean;
  onSubmit: (code: string) => Promise<ManualOutcome>;
  /** The field, for VoiceOver focus to come back to after a result. */
  inputRef?: RefObject<TextInputInstance | null>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const own = useRef<TextInputInstance>(null);
  const input = inputRef ?? own;

  async function submit() {
    if (busy || notReady) return;
    const code = normaliseTypedCode(value);
    if (!code) {
      setError(NOT_A_CODE);
      // Said on every rejected submit, the same error included (VoiceOver has no live regions).
      AccessibilityInfo.announceForAccessibility(NOT_A_CODE);
      input.current?.focus();
      return;
    }
    setError(null);
    const submitted = value;
    const outcome = await onSubmit(code);
    // Cleared only if it's still what was sent: a code typed meanwhile stays for its own Check.
    if (outcome === "verified") setValue((current) => (current === submitted ? "" : current));
  }

  return (
    <View style={styles.row}>
      <View style={styles.field}>
        <TextField
          ref={input}
          label="Type a code"
          value={value}
          onChangeText={(text) => {
            setValue(text);
            if (error) setError(null);
          }}
          error={error ?? undefined}
          help="Like 7KQM-2HXD. Codes never contain O, 0, I or 1."
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          maxLength={20}
          returnKeyType="go"
          submitBehavior="submit"
          onSubmitEditing={() => void submit()}
        />
      </View>
      <Button
        label={notReady ? "Getting the door ready…" : "Check"}
        busyLabel="Checking…"
        busy={busy}
        disabled={notReady}
        variant="solid"
        onPress={() => void submit()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { rowGap: space(1) },
  field: { flexGrow: 1 },
});
