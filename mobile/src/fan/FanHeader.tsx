import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { figma, space, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { displayFits } from "~/ui/display-fit";
import { IconButton } from "~/ui/IconButton";
import { topBarTop } from "~/ui/Screen";

interface Props {
  onBack: () => void;
  /**
   * Up to two 40pt glass icon buttons at the right, 8 apart, in the order given (the event page's ⋯). None
   * on the host page (its Share is in the page) or the account screens.
   */
  actions?: ReactNode;
  /** The content has scrolled under it: a 1pt line shows. */
  divided?: boolean;
  /** Back can't be used right now (the delete screen while deleting): shown dimmed, said as dimmed. */
  backDisabled?: boolean;
  /** A page name centred in the bar, in Bootzy (App v8's settings, report and send screens). */
  title?: string;
  /** A mono line under the name (H9's event, H11's ticket): then the bar ends in a hairline. */
  subtitle?: string;
  /** The space between the name and that line (H11: 8; H9: none). */
  subtitleGap?: number;
}

/**
 * A fan stack screen's header (App v8 E1's top bar): Back at the left, its actions at the right, each a 40pt square
 * glass button (radius 8, a 20 icon), the row 56 from the top of a 390 by 844 phone and 8 above the content. With a
 * page name (F5, F6, F8) the row is 50 from the top; with a line under the name too (H9, H11), both are centred beside
 * Back over a hairline. A name too wide to centre on the screen between Back and the same space at the right takes that
 * space too, so it stays on one line; a username, which has nowhere to break, shrinks to its line instead.
 */
export function FanHeader({ onBack, actions, divided = false, backDisabled, title, subtitle, subtitleGap = 0 }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const room = width - insets.left - insets.right - space(4) - 2 * (BUTTON + space(1));
  const wide = title !== undefined && !actions && !displayFits(title, { fontSize: type.fTitle.fontSize, scale: Math.min(fontScale, MAX_TITLE_SCALE), room });
  const oneWord = title !== undefined && !/\s/.test(title);
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: topBarTop(insets.top) + (title ? 2 : space(1)), backgroundColor: palette.background, borderBottomColor: subtitle ? figma.line : divided ? palette.surfaceBorder : palette.background },
        subtitle ? styles.tall : null,
      ]}
    >
      <View style={[styles.row, { paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right }]}>
        <IconButton glass={40} icon="back" label="Back" onPress={onBack} disabled={backDisabled} />
        {title ? (
          <View testID="page-name" style={[styles.title, wide && styles.wide, { rowGap: subtitleGap }]}>
            <AppText
              variant="fTitle"
              accessibilityRole="header"
              maxFontSizeMultiplier={MAX_TITLE_SCALE}
              numberOfLines={oneWord ? 1 : undefined}
              adjustsFontSizeToFit={oneWord}
              minimumFontScale={oneWord ? 0.5 : undefined}
              style={styles.centred}
            >
              {title}
            </AppText>
            {subtitle ? (
              <AppText variant="fMonoRegular" tone="muted" style={[styles.centred, !wide && subtitle.length <= WIDE_SUBTITLE && styles.wideSubtitle]}>
                {subtitle}
              </AppText>
            ) : null}
          </View>
        ) : null}
        {actions ? <View style={styles.actions}>{actions}</View> : title && !wide ? <View style={styles.balance} /> : null}
      </View>
    </View>
  );
}

/** H11's line runs 24 past the name's column each side, under Back's lower edge: as long as it stays one line there. */
const WIDE_SUBTITLE = 43;
/** Back, and the space that balances it at the right. */
const BUTTON = 40;
const MAX_TITLE_SCALE = 1.6;

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1, paddingBottom: space(1) - 1 },
  row: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { flex: 1, paddingHorizontal: space(1) },
  wide: { paddingRight: 0 },
  centred: { textAlign: "center" },
  // H9: 54 of name and line, 16 to the hairline.
  tall: { paddingBottom: space(2) },
  wideSubtitle: { marginHorizontal: -space(3) },
  balance: { width: BUTTON },
  actions: { flexDirection: "row", columnGap: space(1) },
});
