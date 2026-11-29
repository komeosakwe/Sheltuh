import { StyleSheet, View } from "react-native";
import { doorTones, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { TextLink } from "~/ui/TextLink";
import { DoorIcon } from "./DoorIcon";
import type { OfflineDoorSnapshot } from "./offline/offline-door";
import { useNow } from "./useDoorEvents";

/**
 * The web's offline banner (§5.A5), from NetInfo: amber, with the alert icon and words. NetInfo can be wrong, so
 * scans are still sent while it shows; with the Offline door on it says so.
 */
export function OfflineBanner({ online, offlineDoor }: { online: boolean; offlineDoor: boolean }) {
  if (online) return null;
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <DoorIcon name="alert" size={20} color={doorTones.holdForeground} />
      <AppText variant="label" style={styles.bannerText}>
        {offlineDoor
          ? "You’re offline. Offline door is on: you can let people in and Sheltüh checks them later."
          : "You’re offline. Scans can’t be checked until you reconnect."}
      </AppText>
    </View>
  );
}

const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));

/** "3 let in offline, waiting to sync." and how the sync stands, or null with nothing to say. */
export function syncLine(snapshot: OfflineDoorSnapshot, now: number): string | null {
  const { pending, sync } = snapshot;
  if (pending === 0) return null;
  const waiting = pending === 1 ? "1 let in offline, waiting to sync." : `${pending.toLocaleString("en-AU")} let in offline, waiting to sync.`;
  switch (sync.kind) {
    case "syncing":
      return `${waiting} Syncing…`;
    case "waiting":
      if (sync.why === "rate-limited") return `${waiting} Sheltüh asked this phone to wait: trying again in ${minutes(sync.until - now)} min.`;
      if (sync.why === "paced") return `${waiting} Pacing them so live scans come first: more in ${minutes(sync.until - now)} min.`;
      return `${waiting} Sheltüh can’t be reached: trying again shortly.`;
    case "signed-out":
      return `${waiting} Sheltüh didn’t accept this sign-in: check again to sync them.`;
    default:
      return waiting;
  }
}

/**
 * How this phone's offline let-ins stand, under the scanner: waiting, syncing, or paused (sign in again), and a
 * way to the ones that need review.
 */
export function SyncStatus({
  snapshot,
  needsReview,
  onReview,
  onSignIn,
}: {
  snapshot: OfflineDoorSnapshot;
  needsReview: number;
  onReview: () => void;
  onSignIn: () => void;
}) {
  const now = useNow(15_000);
  const line = syncLine(snapshot, now);
  if (!line && needsReview === 0) return null;
  return (
    <View style={styles.status}>
      {line ? (
        <AppText variant="bodyS" accessibilityLiveRegion="polite">
          {line}
        </AppText>
      ) : null}
      {snapshot.pending > 0 && snapshot.sync.kind === "signed-out" ? <Button label="Check again" variant="solid" onPress={onSignIn} /> : null}
      {needsReview > 0 ? (
        <TextLink
          label={needsReview === 1 ? "1 offline let-in needs review" : `${needsReview.toLocaleString("en-AU")} offline let-ins need review`}
          onPress={onReview}
          variant="label"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    minHeight: TARGET_MIN,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
    paddingHorizontal: space(2),
    paddingVertical: space(1.5),
    backgroundColor: doorTones.hold,
  },
  bannerText: { flex: 1, color: doorTones.holdForeground },
  status: { rowGap: space(1) },
});
