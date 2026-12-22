import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { IconButton } from "~/ui/IconButton";
import { topBarTop } from "~/ui/Screen";

interface Props {
  onBack: () => void;
  /**
   * Up to two 40pt glass icon buttons at the right, 8 apart, in the order given (the event page: Share, then Save). None
   * on the host page (its Share is in the page) or the account screens.
   */
  actions?: ReactNode;
  /** The content has scrolled under it: a 1pt line shows. */
  divided?: boolean;
  /** Back can't be used right now (the delete screen while deleting): shown dimmed, said as dimmed. */
  backDisabled?: boolean;
}

/**
 * A fan stack screen's header (App v8 E1's top bar): Back at the left, its actions at the right, each a 40pt square
 * glass button (radius 8, a 20 icon), the row 56 from the top of a 390 by 844 phone and 8 above the content; no
 * title (the screen's own heading follows).
 */
export function FanHeader({ onBack, actions, divided = false, backDisabled }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: topBarTop(insets.top) + space(1), backgroundColor: palette.background, borderBottomColor: divided ? palette.surfaceBorder : palette.background },
      ]}
    >
      <View style={[styles.row, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        <IconButton glass={40} icon="back" label="Back" onPress={onBack} disabled={backDisabled} />
        {actions ? <View style={styles.actions}>{actions}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1, paddingBottom: space(1) - 1 },
  row: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  actions: { flexDirection: "row", columnGap: space(1) },
});
