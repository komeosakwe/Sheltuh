import { useRouter, type Href } from "expo-router";
import { useState, type RefObject } from "react";
import { AccessibilityInfo, StyleSheet, type HostInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { blockMember, type MemberTarget } from "~/api/people";
import { removeFollower } from "~/api/social";
import { MenuRow } from "~/fan/MenuRow";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { DialogSheet } from "~/ui/DialogSheet";
import { Sheet } from "~/ui/Sheet";
import { peopleStore } from "./people-store";

const REMOVE_FAILED = "Couldn’t remove them. Try again.";
const BLOCK_FAILED = "Couldn’t block them. Try again.";
/** Blocking's effect, and that it's undone in Privacy (App v8 U4's words). */
export const blockBody = (first: string) =>
  `${first} won’t see your profile or which events you’re going to, and you won’t see theirs. They aren’t told. Unblock any time in Privacy.`;

/**
 * A member's ⋯ menu (App v8 U3): Report, and Block, which asks first (U4). For a profile, or for
 * someone on a list who hasn't made theirs visible (by their place on that list).
 */
export function MemberMenu({
  visible,
  api,
  target,
  name,
  onClose,
  onBlocked,
  onOpen,
  followsYou = false,
  onRemoved,
  returnFocusTo,
}: {
  visible: boolean;
  api: ApiClient;
  target: MemberTarget;
  name: string;
  onClose: () => void;
  onBlocked: () => void;
  /** Opens the report page: from a sheet, which has to close first. Default: pushed over this screen. */
  onOpen?: (href: Href) => void;
  /** They follow this account: the menu can take them off its followers. */
  followsYou?: boolean;
  onRemoved?: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const router = useRouter();
  const onReport = onOpen ?? ((href: Href) => router.push(href));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // App v8 U3 and U4 use the first name.
  const first = name.split(" ")[0] || name;
  const close = () => {
    if (busy) return;
    setAsking(false);
    setFailed(null);
    onClose();
  };
  const block = () => {
    setBusy(true);
    setFailed(null);
    blockMember(api, target).then(
      () => {
        setBusy(false);
        setAsking(false);
        announceQueued(`Blocked ${name}`);
        onClose();
        onBlocked();
      },
      (error: unknown) => {
        const text = error instanceof ApiError && error.status < 500 && error.message ? error.message : BLOCK_FAILED;
        setBusy(false);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };
  const remove = (profileId: string) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    removeFollower(api, profileId).then(
      () => {
        setBusy(false);
        announceQueued(`${name} doesn’t follow you any more`);
        onRemoved?.();
        onClose();
      },
      (error: unknown) => {
        const text = error instanceof ApiError && error.message ? error.message : REMOVE_FAILED;
        setBusy(false);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };
  return (
    <>
      <Sheet menu visible={visible && !asking} title={name} onClose={close} returnFocusTo={returnFocusTo}>
        <MenuRow
          title={`Report ${first}`}
          icon="help"
          onPress={() => {
            peopleStore.reportOn({ target, name });
            close();
            onReport("/people/report");
          }}
        />
        {followsYou && "profileId" in target ? <MenuRow title="Remove follower" icon="close" role="button" onPress={() => remove(target.profileId)} /> : null}
        {failed ? (
          <AppText variant="fBodyS" tone="danger">
            {failed}
          </AppText>
        ) : null}
        <MenuRow title={`Block ${first}`} icon="privacy" role="button" onPress={() => setAsking(true)} />
      </Sheet>
      <DialogSheet
        visible={visible && asking}
        title={`Block ${first}?`}
        body={blockBody(first)}
        secondary={{ label: "Cancel", onPress: close }}
        primary={{ label: "Block", hint: `Blocks ${name}`, onPress: block }}
        dismissLabel="Cancel"
        busyLabel={busy ? "Blocking…" : undefined}
        onDismiss={close}
      >
        {failed ? (
          <AppText variant="fBodyS" tone="danger" style={styles.failed}>
            {failed}
          </AppText>
        ) : null}
      </DialogSheet>
    </>
  );
}

const styles = StyleSheet.create({ failed: { marginTop: space(1) } });
