import { StyleSheet, Text, View } from "react-native";
import { canRetry, type DoorTone, type UndoTarget } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { door, doorTones, fonts, space, type, type Palette } from "~/theme/tokens";
import { Button } from "~/ui/Button";
import { DoorIcon, HazardBand, type DoorIconName } from "./DoorIcon";
import { toneOf, type AppDoorResult } from "./door-result";
import { panelCopy, type PanelLine } from "./door-words";

const ICON: Record<DoorTone, DoorIconName> = { admit: "check", refuse: "cross", hold: "alert" };

/**
 * Each panel re-skins its buttons to its fill, as the web's panels reset the tokens locally (§5.A4): text, outline
 * and solid pills follow the fill.
 */
const PANEL_PALETTE: Record<DoorTone, Palette> = {
  admit: { ...door, background: doorTones.admit, card: doorTones.admit, foreground: doorTones.admitForeground, muted: doorTones.admitForeground, accent: doorTones.admitForeground, accentForeground: doorTones.admit },
  refuse: { ...door, background: doorTones.refuse, card: doorTones.refuse, foreground: doorTones.refuseForeground, muted: doorTones.refuseForeground, accent: doorTones.refuseForeground, accentForeground: doorTones.refuse },
  hold: door,
};

/**
 * What undoing the admission behind an `already_checked_in` answer needs (the web's undoTargetOf): null when the
 * server sent no admission to undo, and for every other result.
 */
export function undoTargetOf(result: AppDoorResult): UndoTarget | null {
  if (result.kind !== "server") return null;
  const { outcome, checkInId, checkedInAt, ticket } = result.result;
  if (outcome !== "already_checked_in" || !checkInId || !checkedInAt || !ticket) return null;
  return { checkInId, at: checkedInAt, codeLast4: ticket.codeLast4, ticketTypeName: ticket.ticketTypeName };
}

interface Props {
  result: AppDoorResult;
  /** A retry's request is out: Retry says "Retrying…", the rest wait, and the panel stays. */
  retrying: boolean;
  /** The offline let-in is being saved: every button waits (no label changes). */
  saving: boolean;
  timeZone: string;
  onRetry: () => void;
  onDismiss: () => void;
  onSignIn: () => void;
  onBack: () => void;
  onLetInOffline: () => void;
  /** Offered for an `already_checked_in` answer that carries its admission. */
  onUndo?: (target: UndoTarget) => void;
  /** A finger is on the panel: the auto-return waits. */
  onPauseChange: (paused: boolean) => void;
  /** VoiceOver is on: panels don't go by themselves, so every one has a way back to the viewfinder. */
  screenReader?: boolean;
}

function Line({ line, color }: { line: PanelLine; color: string }) {
  const style = [line.large ? styles.large : line.strong ? styles.strong : styles.detail, { color }];
  return (
    <Text style={style}>
      {line.parts
        ? line.parts.map((part) => (
            <Text key={part.text} style={part.strong ? styles.strongInline : undefined}>
              {part.text}
            </Text>
          ))
        : line.text}
    </Text>
  );
}

/**
 * One scan's answer, filling the scanner slot (docs/design/check-in.md §5.A4): Let in (green fill), Don't let in
 * (red fill) or Not verified (ink with an amber frame and hazard bands), each with its own word, icon and
 * treatment, so colour is never the only signal. It appears and goes without animation, and the scan rules keep
 * it from changing more than once a second (WCAG 2.3.1). VoiceOver hears it from the announcement, not here.
 */
export function ResultPanel({
  result,
  retrying,
  saving,
  timeZone,
  onRetry,
  onDismiss,
  onSignIn,
  onBack,
  onLetInOffline,
  onUndo,
  onPauseChange,
  screenReader = false,
}: Props) {
  const tone = toneOf(result);
  const palette = PANEL_PALETTE[tone];
  const copy = panelCopy(result, new Date(), timeZone);
  const ink = tone === "hold" ? doorTones.hold : palette.foreground;

  const actions: { label: string; busyLabel?: string; variant: "solid" | "outline"; onPress: () => void }[] = [];
  if (result.kind === "unverified") {
    const expired = result.reason === "sign-in-expired";
    if (result.reason !== "sign-in-expired" && canRetry(result.reason)) actions.push({ label: "Retry", busyLabel: "Retrying…", variant: "solid", onPress: onRetry });
    // A 401, or an expired sign-in: A1's session check (never a sign-out from here); a good session retries the scan.
    if (expired || result.reason === "signed-out") actions.push({ label: "Check again", variant: "solid", onPress: onSignIn });
    if (result.reason === "no-access") actions.push({ label: "Back to your events", variant: "solid", onPress: onBack });
    actions.push({ label: "Scan another", variant: "outline", onPress: onDismiss });
  } else if (result.kind === "offline") {
    // Retry first: the signal may be back. Letting them in unchecked is the outline choice.
    actions.push({ label: "Retry", busyLabel: "Retrying…", variant: "solid", onPress: onRetry });
    if (result.problem !== "full") actions.push({ label: "Let in, check later", variant: "outline", onPress: onLetInOffline });
    actions.push({ label: "Don’t let in", variant: "outline", onPress: onDismiss });
  } else if (result.kind === "queued" || tone === "admit") {
    // These return by themselves; with VoiceOver on they wait, so they say how to go back.
    if (screenReader) actions.push({ label: "Scan next", variant: "outline", onPress: onDismiss });
  } else if (tone === "hold") {
    // A server answer this build doesn't recognise: no Retry (the same request id replays the same answer).
    actions.push({ label: "Scan another", variant: "outline", onPress: onDismiss });
  } else if (tone === "refuse") {
    actions.push({ label: "Scan next", variant: "outline", onPress: onDismiss });
    const target = onUndo ? undoTargetOf(result) : null;
    if (target && onUndo) actions.push({ label: "Undo check-in", variant: "outline", onPress: () => onUndo(target) });
  }

  return (
    <PaletteScope palette={palette}>
      <View
        testID="result-panel"
        style={[styles.panel, { backgroundColor: palette.background }, tone === "hold" && styles.holdFrame]}
        onTouchStart={() => onPauseChange(true)}
        onTouchEnd={() => onPauseChange(false)}
        onTouchCancel={() => onPauseChange(false)}
      >
        {tone === "hold" ? <HazardBand color={doorTones.hold} /> : null}
        <View style={styles.body}>
          <View style={styles.headRow}>
            <DoorIcon name={ICON[tone]} size={48} color={ink} />
            {/* Capped at 1.5× so "DON'T LET IN" still fits beside its icon at the largest text sizes. */}
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.5} style={[styles.headline, { color: ink }]}>
              {copy.headline.toUpperCase()}
            </Text>
          </View>
          <Text style={[styles.reason, { color: palette.foreground }]}>{copy.reason}</Text>
          {copy.lines.map((line) => (
            <Line key={line.text} line={line} color={palette.foreground} />
          ))}
          {actions.length > 0 ? (
            <View style={styles.actions}>
              {actions.map((action) => (
                <Button
                  key={action.label}
                  label={action.label}
                  busyLabel={action.busyLabel}
                  busy={retrying && action.busyLabel !== undefined}
                  disabled={saving || (retrying && action.busyLabel === undefined)}
                  variant={action.variant}
                  onPress={action.onPress}
                />
              ))}
            </View>
          ) : null}
        </View>
        {tone === "hold" ? <HazardBand color={doorTones.hold} /> : null}
      </View>
    </PaletteScope>
  );
}

const styles = StyleSheet.create({
  panel: { flexGrow: 1 },
  holdFrame: { borderWidth: 2, borderColor: doorTones.hold },
  body: { flexGrow: 1, padding: space(2), rowGap: space(1) },
  headRow: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5) },
  headline: { flexShrink: 1, fontFamily: fonts.bold, fontSize: 40, lineHeight: 42, letterSpacing: -0.4 },
  reason: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 28 },
  detail: type.body,
  strong: { ...type.body, fontFamily: fonts.semibold },
  strongInline: { fontFamily: fonts.semibold },
  large: { fontFamily: fonts.semibold, fontSize: 24, lineHeight: 32 },
  actions: { marginTop: "auto", paddingTop: space(1), rowGap: space(1) },
});
