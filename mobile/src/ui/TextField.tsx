import { forwardRef, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { figma, radius, space, strokeControl, type } from "~/theme/tokens";
import { AppText } from "./AppText";
import { fieldStroke } from "./fan-look";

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
  /** The box's least height, when a frame draws it taller than A2–A6's 58 (E4's are 60). */
  minHeight?: number;
  /** On the raised grey App v8 draws a long field's box with the subtle 1pt line (H9), orange once focused. */
  subtle?: boolean;
}

/** App v8's field (A2–A6): 58 tall, its mono label inside the stroke, over the text. */
const FIELD_HEIGHT = 58;

/**
 * A labelled field (App v8 A2–A6): the label in mono inside the box, over the text; the 1.5pt `foreground` stroke at
 * rest (WCAG 1.4.11, docs/design/app-fan-b1.md #19), 2pt in orange while focused, red with an error (also in words).
 * A tap anywhere on the box focuses the text. VoiceOver reads the label (or `accessibilityLabel`, a fuller name for the
 * same field), then the error.
 */
export const TextField = forwardRef<TextInputInstance, Props>(function TextField({ label, error, formError, help, minHeight, subtle = false, onFocus, onBlur, accessibilityLabel: spoken, ...input }, ref) {
  const palette = usePalette();
  const look = useFanLook();
  const said = error ?? formError;
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  // The form's ref (to focus a field with an error) and the box's own (a tap on the box focuses the text).
  const setRef = (node: TextInputInstance | null) => {
    inputRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };
  const stroke = said ? { borderColor: palette.danger, borderWidth: focused ? 2 : strokeControl } : subtle && !focused ? { borderColor: figma.line, borderWidth: 1 } : fieldStroke(look, palette, focused);
  return (
    <View style={styles.field}>
      {/* The box is for the pointer only: the input says its own name (with any error), so the label is hidden. */}
      <Pressable
        accessible={false}
        onPress={() => inputRef.current?.focus()}
        style={[styles.box, stroke, { paddingHorizontal: space(2) + strokeControl - stroke.borderWidth, paddingVertical: space(1) + strokeControl - stroke.borderWidth }, minHeight ? { minHeight } : null, subtle && styles.long]}
      >
        <AppText variant="fMonoRegular" tone="muted" accessibilityElementsHidden importantForAccessibility="no">
          {label}
        </AppText>
        <TextInput
          ref={setRef}
          {...input}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          accessibilityLabel={said ? `${spoken ?? label}. ${said}` : (spoken ?? label)}
          aria-invalid={said ? true : undefined}
          placeholderTextColor={palette.muted}
          selectionColor={palette.foreground}
          style={[type.fBodyM, styles.input, { color: palette.foreground }]}
        />
      </Pressable>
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
  box: { minHeight: FIELD_HEIGHT, justifyContent: "center", rowGap: 2, borderRadius: radius.control + 2 },
  // H9: the words start at the top, close under the label.
  long: { justifyContent: "flex-start", rowGap: -1 },
  // The box has the height and the padding; the text has none of its own (Android adds some).
  input: { minHeight: 24, padding: 0 },
});
