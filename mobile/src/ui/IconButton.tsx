import type { Ref } from "react";
import { Pressable, StyleSheet, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, TARGET_MIN } from "~/theme/tokens";
import { Icon, type IconName } from "./Icon";

interface Props {
  icon: IconName;
  /** What a screen reader calls it ("Back", "Share Neon Static"). */
  label: string;
  onPress: () => void;
  /** A toggle's state (Save): said as "Selected". */
  selected?: boolean;
  /** A request is out (said as busy; taps still reach `onPress`). */
  busy?: boolean;
  hint?: string;
  /** Can't be used right now (the delete screen's Back while deleting): dimmed, said as dimmed, taps ignored. */
  disabled?: boolean;
  /** For giving focus back to it (a sheet it opened). */
  ref?: Ref<PressableInstance>;
}

/** A 48pt icon button (docs/design/app-fan-b1.md §6.1, §5.5): a 24 `foreground` icon, the pressed fill radius 8. */
export function IconButton({ icon, label, onPress, selected, busy, hint, disabled, ref }: Props) {
  const palette = usePalette();
  const state = selected === undefined && busy === undefined && disabled === undefined ? undefined : { selected, busy, disabled };
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={state}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.target, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} color={disabled ? palette.muted : palette.foreground} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: TARGET_MIN, height: TARGET_MIN, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});
