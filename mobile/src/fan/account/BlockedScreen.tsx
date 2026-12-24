import { useCallback, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { getBlocks, unblockMember } from "~/api/people";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { FeedFooter } from "~/fan/FeedParts";
import { TabPlaceholder } from "~/fan/member/TabState";
import { usePagedList } from "~/fan/usePagedList";
import type { BlockRecord } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space, TARGET_MIN } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { StateMessage } from "~/ui/StateMessage";
import { SettingsScreen } from "./SettingsScreen";

/** Someone blocked while they had no profile: no name was kept. */
export const NO_NAME = "Member without a name";
export const BLOCK_EFFECT = "You don’t see each other on Who’s going lists, and can’t open each other’s profiles.";
const UNBLOCK_FAILED = "Couldn’t unblock them. Try again.";

const keyOf = (block: BlockRecord) => block.blockId;

/** Everyone this account has blocked, each with Unblock. */
export function BlockedScreen() {
  const api = useApiClient();
  const { state: auth } = useAuth();
  const account = auth.status === "signed-in" ? auth.userId : null;
  return <SettingsScreen title="Blocked people">{api && account ? <Blocks key={account} api={api} /> : null}</SettingsScreen>;
}

function Blocks({ api }: { api: ApiClient }) {
  const load = useCallback((cursor: string | null, signal: AbortSignal) => getBlocks(api, cursor, signal), [api]);
  const { state, reload, loadMore, remove } = usePagedList(load, keyOf);
  if (state.status === "loading") return <TabPlaceholder label="Loading the people you’ve blocked" />;
  if (state.status === "error") {
    return <StateMessage alert title="Couldn’t load the people you’ve blocked" body={state.message} action={{ label: "Try again", onPress: reload }} />;
  }
  if (state.items.length === 0 && !state.nextCursor) return <StateMessage title="Nobody blocked" body="Block someone from their profile, under the ⋯ button." />;
  return (
    <View>
      <AppText variant="fBodyS" tone="muted">
        {BLOCK_EFFECT}
      </AppText>
      {state.items.map((block) => (
        <BlockRow key={block.blockId} api={api} block={block} onUnblocked={() => remove(block.blockId)} />
      ))}
      <FeedFooter next={state.nextCursor ? "button" : "end"} loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} />
    </View>
  );
}

function BlockRow({ api, block, onUnblocked }: { api: ApiClient; block: BlockRecord; onUnblocked: () => void }) {
  const palette = usePalette();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const name = block.displayName ?? NO_NAME;
  const unblock = () => {
    setBusy(true);
    setFailed(null);
    unblockMember(api, block.blockId).then(
      () => {
        announceQueued(`Unblocked ${name}`);
        onUnblocked();
      },
      (error: unknown) => {
        const text = error instanceof ApiError && error.status === 0 ? error.message : UNBLOCK_FAILED;
        setBusy(false);
        setFailed(text);
        AccessibilityInfo.announceForAccessibility(text);
      },
    );
  };
  return (
    <View style={[styles.row, { borderBottomColor: palette.surfaceBorder }]}>
      <View style={styles.line}>
        <AppText variant="fBodySStrong" tone={block.displayName ? undefined : "muted"} style={styles.name}>
          {name}
        </AppText>
        <Button size="s" hug variant="outline" label="Unblock" accessibilityLabel={`Unblock ${name}`} busy={busy} busyLabel="Unblocking…" onPress={unblock} />
      </View>
      {failed ? (
        <AppText variant="fBodyS" tone="danger">
          {failed}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderBottomWidth: 1, paddingVertical: space(1.5) },
  line: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(2) },
  name: { flex: 1 },
});
