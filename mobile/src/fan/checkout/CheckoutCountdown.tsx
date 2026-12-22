import { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { countdownAnnouncement, formatCountdown, msUntilNextSecond } from "~/shared";
import { usePalette } from "~/theme/palette";
import { brand, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { announceQueued } from "~/ui/announce";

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

/** The time left as App v8's hold bar shows it: "9:42", "14:05" (the shared mm:ss without a leading zero). */
export function holdTime(msLeft: number): string {
  return formatCountdown(msLeft).replace(/^0(?=\d:)/, "");
}

/** The bar's words (App v8 E4). */
export const HOLD_LABEL = "Tickets held for you";

/**
 * App v8 E4's hold bar, at the top of the checkout: "Tickets held for you" and the time left, mm:ss in orange mono, on
 * the `surface` grey (radius 8). Worked out from the server's deadline each second (never by counting ticks) and again
 * when the app comes back to the front. One element, labelled with the time; not a live region: only the shared
 * announcements (5:00, 1:00, time's up) are said.
 */
export function CheckoutCountdown({ deadline, onExpire, now = Date.now }: Props) {
  const palette = usePalette();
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

  return (
    <View
      testID="checkout-countdown"
      accessible
      accessibilityLabel={`${HOLD_LABEL}, ${countdownWords(msLeft)} left`}
      style={[styles.bar, { backgroundColor: palette.surface }]}
    >
      <AppText variant="fBodyS" tone="muted" style={styles.words}>
        {HOLD_LABEL}
      </AppText>
      <AppText variant="fMono" style={[styles.time, { color: brand.signal }]}>
        {holdTime(msLeft)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 34,
    borderRadius: radius.control,
    paddingHorizontal: space(2),
    paddingVertical: space(1),
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
  },
  words: { flex: 1 },
  time: { fontVariant: ["tabular-nums"] },
});
