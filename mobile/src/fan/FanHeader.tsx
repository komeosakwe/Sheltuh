import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { IconButton } from "~/ui/IconButton";

interface Props {
  onBack: () => void;
  /**
   * Up to two 48pt icon buttons at the right, no gap, in the order given (the event page: Share, then Save). None
   * on the host page (its Share is in the page) or the account screens.
   */
  actions?: ReactNode;
  /** The content has scrolled under it: a 1pt line shows. */
  divided?: boolean;
  /** Back can't be used right now (the delete screen while deleting): shown dimmed, said as dimmed. */
  backDisabled?: boolean;
}

/**
 * A fan stack screen's header (docs/design/app-fan-b1.md §6.1): Back at the left, its actions at the right, no
 * title (the screen's own heading follows).
 */
export function FanHeader({ onBack, actions, divided = false, backDisabled }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: insets.top, backgroundColor: palette.background, borderBottomColor: divided ? palette.surfaceBorder : palette.background },
      ]}
    >
      <View style={[styles.row, { paddingLeft: space(1) + insets.left, paddingRight: space(1) + insets.right }]}>
        <IconButton icon="back" label="Back" onPress={onBack} disabled={backDisabled} />
        {actions ? <View style={styles.actions}>{actions}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1 },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  actions: { flexDirection: "row" },
});
