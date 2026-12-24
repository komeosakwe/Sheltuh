import { useState, type Ref } from "react";
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { figma, radius, space, strokeControl, type } from "~/theme/tokens";
import { SEARCH_PLACEHOLDER } from "./FeedParts";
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

/** App v8's search bar (C6): 40pt tall, radius 8, the glass fill; its stroke per fieldStroke (1.5pt white at rest, focused 2pt orange). */
const FIELD_HEIGHT = 40;

/**
 * Search's field: App v8's search bar (`App / Top bar`, C6): 40pt, radius 8, glass fill, padding 16, a 20pt search
 * mark 8 from "Events, artists, venues", and a Clear search button once there's text. The field is 40 tall as drawn;
 * the clear button's slop takes it to 48.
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
          backgroundColor: figma.glass,
          ...stroke,
          // The text stays put when the stroke's width changes.
          paddingLeft: space(2) - stroke.borderWidth,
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
        placeholder={SEARCH_PLACEHOLDER}
        placeholderTextColor={palette.muted}
        selectionColor={palette.foreground}
        accessibilityLabel="Search events"
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={MAX_QUERY_LENGTH}
        style={[type.fBodyS, styles.input, { color: palette.foreground }]}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          // 40 wide inside the field; the slop makes it 48 by 48.
          hitSlop={4 + FOCUSED_STROKE}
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
    minHeight: FIELD_HEIGHT,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
  },
  input: { flex: 1, minHeight: FIELD_HEIGHT - 2 * strokeControl, paddingVertical: space(1) },
  clear: { width: FIELD_HEIGHT, minHeight: FIELD_HEIGHT - 2 * FOCUSED_STROKE, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});
