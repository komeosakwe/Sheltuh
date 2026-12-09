import { forwardRef } from "react";
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN, type } from "~/theme/tokens";
import { AppText } from "./AppText";

interface Props extends Omit<TextInputProps, "style"> {
  label: string;
  /** Shown under the field, said with its name, and marked on the stroke. */
  error?: string;
  /**
   * A form-level error this field is part of (e.g. "That email and password don't match"): marked on the stroke
   * and said with the field's name, but shown once, under the form.
   */
  formError?: string;
  /** A line under the field (e.g. the password rules), kept above an error. */
  help?: string;
}

/**
 * A labelled field: its label 8pt above (the web's AuthShell), 48pt tall at least, the 1.5pt stroke (red with
 * an error, which is also in words). VoiceOver reads the label, then the error.
 */
export const TextField = forwardRef<TextInputInstance, Props>(function TextField({ label, error, formError, help, ...input }, ref) {
  const palette = usePalette();
  const said = error ?? formError;
  return (
    <View style={styles.field}>
      {/* The input says its own name (with any error), so VoiceOver doesn't read the label twice. */}
      <AppText variant="label" accessibilityElementsHidden importantForAccessibility="no">
        {label}
      </AppText>
      <TextInput
        ref={ref}
        {...input}
        accessibilityLabel={said ? `${label}. ${said}` : label}
        aria-invalid={said ? true : undefined}
        placeholderTextColor={palette.muted}
        selectionColor={palette.foreground}
        style={[
          type.body,
          styles.input,
          {
            color: palette.foreground,
            backgroundColor: palette.card,
            borderColor: said ? palette.danger : palette.foreground,
          },
        ]}
      />
      {help ? (
        <AppText variant="bodyS" tone="muted">
          {help}
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="bodyS" tone="danger" accessibilityElementsHidden importantForAccessibility="no">
          {error}
        </AppText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  field: { rowGap: space(1) },
  input: {
    minHeight: TARGET_MIN,
    borderWidth: strokeControl,
    borderRadius: radius.control,
    paddingHorizontal: space(2),
    paddingVertical: space(1.5),
  },
});
