import { useRouter } from "expo-router";
import { useState, type RefObject } from "react";
import { AccessibilityInfo, StyleSheet, View, type HostInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { blockMember, type MemberTarget } from "~/api/people";
import { MenuRow } from "~/fan/MenuRow";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { Sheet } from "~/ui/Sheet";
import { peopleStore } from "./people-store";

const BLOCK_FAILED = "Couldn’t block them. Try again.";
/** Blocking's effect, and that it's undone in Privacy. */
export const BLOCK_BODY = "You won’t see each other on Who’s going lists, or be able to open each other’s profiles. We won’t tell them. You can unblock them in Privacy.";

/**
 * A member's ⋯ menu (App v8 U3): Report, and Block, which asks first (U4) in the same sheet. For a profile, or for
 * someone on a list who hasn't made theirs visible (by their place on that list).
 */
export function MemberMenu({
  visible,
  api,
  target,
  name,
  onClose,
  onBlocked,
  returnFocusTo,
}: {
  visible: boolean;
  api: ApiClient;
  target: MemberTarget;
  name: string;
  onClose: () => void;
  onBlocked: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const router = useRouter();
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
        peopleStore.blocked();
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
  return (
    <Sheet visible={visible} title={asking ? `Block ${first}?` : name} onClose={close} returnFocusTo={returnFocusTo}>
      {asking ? (
        <View style={styles.block}>
          <AppText variant="fBodyS" tone="muted">
            {BLOCK_BODY}
          </AppText>
          {failed ? (
            <AppText variant="fBodyS" tone="danger">
              {failed}
            </AppText>
          ) : null}
          <ButtonPair gap={space(1)}>
            <Button paired variant="outline" label="Cancel" disabled={busy} onPress={close} />
            <Button paired variant="signal" label="Block" accessibilityLabel={`Block ${name}`} busy={busy} busyLabel="Blocking…" onPress={block} />
          </ButtonPair>
        </View>
      ) : (
        <View>
          <MenuRow
            title={`Report ${first}`}
            icon="help"
            onPress={() => {
              peopleStore.reportOn({ target, name });
              close();
              router.push("/people/report");
            }}
          />
          <MenuRow
            title={`Block ${first}`}
            icon="privacy"
            role="button"
            last
            onPress={() => {
              setAsking(true);
              AccessibilityInfo.announceForAccessibility(`Block ${first}? ${BLOCK_BODY}`);
            }}
          />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({ block: { rowGap: space(2) } });
