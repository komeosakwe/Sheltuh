import { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { countdownAnnouncement, formatCountdown, isCountdownUrgent, msUntilNextSecond } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { brand, fonts, radius, space, strokeControl } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { announceQueued } from "~/ui/announce";
import { Icon } from "~/ui/Icon";

/** "14 minutes 32 seconds": the countdown as a screen reader says it. */
export function countdownWords(msLeft: number): string {
  const [mm, ss] = formatCountdown(msLeft).split(":").map(Number) as [number, number];
  const minutes = mm > 0 ? `${mm} ${mm === 1 ? "minute" : "minutes"}` : "";
  const seconds = ss > 0 || mm === 0 ? `${ss} ${ss === 1 ? "second" : "seconds"}` : "";
  return [minutes, seconds].filter(Boolean).join(" ");
}

interface Props {
  /** The pay deadline on this phone's clock (ms). */
  deadline: number;
  /** Once, as it reaches zero. */
  onExpire: () => void;
  now?: () => number;
}

/**
 * "Complete your order in 14:32" (docs/design/app-fan-b4.md §5.5), pinned under the header: worked out from the
 * deadline each second (never by counting ticks) and again when the app comes back to the front. Urgent at 2:00 and
 * under: the clock icon and semibold words, orange under the Figma look (5.42:1 on `card`), so colour is never the
 * only signal. One element, labelled with the time; not a live region: only the shared announcements (5:00, 1:00,
 * time's up) are said.
 */
export function CheckoutCountdown({ deadline, onExpire, now = Date.now }: Props) {
  const palette = usePalette();
  const look = useFanLook();
  const [msLeft, setMsLeft] = useState(() => deadline - now());
  const before = useRef(msLeft);
  const expired = useRef(false);
  const latest = useRef({ onExpire, now });
  useEffect(() => {
    latest.current = { onExpire, now };
  }, [onExpire, now]);

  useEffect(() => {
    expired.current = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const left = deadline - latest.current.now();
      const said = countdownAnnouncement(before.current, left);
      if (said) announceQueued(said);
      before.current = left;
      setMsLeft(left);
      if (left <= 0) {
        if (!expired.current) {
          expired.current = true;
          latest.current.onExpire();
        }
        return;
      }
      timer = setTimeout(tick, msUntilNextSecond(left));
    };
    tick();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      if (timer) clearTimeout(timer);
      tick();
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [deadline]);

  const urgent = isCountdownUrgent(msLeft);
  const signal = urgent && look.factTone === "signal";
  const ink = signal ? brand.signal : palette.foreground;
  return (
    <View style={[styles.strip, { backgroundColor: palette.background }]}>
      <View
        testID="checkout-countdown"
        accessible
        accessibilityLabel={`Complete your order in ${countdownWords(msLeft)}`}
        style={[styles.box, { backgroundColor: palette.card, borderColor: ink }]}
      >
        {urgent ? <Icon name="recent" size={20} color={ink} /> : null}
        <AppText variant="bodyS" style={[styles.words, { color: ink }, urgent && { fontFamily: fonts.semibold }]}>
          {"Complete your order in "}
          <AppText variant="metaM" style={{ color: ink, fontFamily: fonts.semibold }}>
            {formatCountdown(msLeft)}
          </AppText>
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { paddingVertical: space(1), paddingHorizontal: space(2) },
  box: {
    minHeight: 48,
    borderRadius: radius.control,
    borderWidth: strokeControl,
    paddingHorizontal: space(2),
    flexDirection: "row",
    columnGap: space(1),
    alignItems: "center",
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
  },
  words: { flexShrink: 1 },
});
