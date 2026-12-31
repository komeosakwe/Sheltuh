import { useState, type Ref } from "react";
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN, type } from "~/theme/tokens";
import { fieldStroke } from "~/ui/fan-look";
import { Icon } from "~/ui/Icon";
import { MAX_QUERY_LENGTH } from "./useSearch";

/** The thickest the field's stroke gets (focused, fieldStroke): the clear button keeps clear of it. */
const FOCUSED_STROKE = 2;

interface Props {
  value: string;
  onChangeText: (text: string) => void;
  /** The keyboard's Search key. */
  onSubmit: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  ref?: Ref<TextInputInstance>;
}

/**
 * Search's field (docs/design/app-fan-b1.md §5.9): 48pt, radius 8, the `card` fill with its stroke per fieldStroke
 * (the 1.5 white stroke at rest; focused, 2pt in the Figma's orange, §9 #5), a search mark, and a Clear search button
 * once there's text.
 */
export function SearchField({ value, onChangeText, onSubmit, onFocus, onBlur, ref }: Props) {
  const palette = usePalette();
  const look = useFanLook();
  const [focused, setFocused] = useState(false);
  const stroke = fieldStroke(look, palette, focused);
  return (
    <View
      testID="search-field"
      style={[
        styles.field,
        {
          backgroundColor: palette.card,
          ...stroke,
          // The text stays put when the stroke's width changes.
          paddingLeft: space(1.5) - (stroke.borderWidth - strokeControl),
        },
      ]}
    >
      <Icon name="search" size={20} color={palette.muted} />
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        onFocus={() => {
          setFocused(true);
          onFocus?.();
        }}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        placeholder="Events, hosts, venues"
        placeholderTextColor={palette.muted}
        selectionColor={palette.foreground}
        accessibilityLabel="Search events"
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={MAX_QUERY_LENGTH}
        style={[type.body, styles.input, { color: palette.foreground }]}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          // Inside the field's stroke it's 48 wide; the slop makes it 48 tall too.
          hitSlop={FOCUSED_STROKE}
          onPress={() => onChangeText("")}
          style={({ pressed }) => [styles.clear, pressed && { backgroundColor: palette.hover }]}
        >
          <Icon name="close" size={20} color={palette.foreground} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flex: 1,
    minHeight: TARGET_MIN,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
  },
  input: { flex: 1, minHeight: TARGET_MIN - 2 * strokeControl, paddingVertical: space(1) },
  clear: { width: TARGET_MIN, minHeight: TARGET_MIN - 2 * FOCUSED_STROKE, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});
