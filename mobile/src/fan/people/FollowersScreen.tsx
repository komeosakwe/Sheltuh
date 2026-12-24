import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { approveRequest, declineAllRequests, declineRequest, getMemberList, getSocialCounts, type MemberList } from "~/api/social";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { SettingsScreen } from "~/fan/account/SettingsScreen";
import { useMyAccount } from "~/fan/account/useMyAccount";
import { FeedFooter } from "~/fan/FeedParts";
import { ConfirmEmailState } from "~/fan/member/ConfirmEmailState";
import { TabPlaceholder } from "~/fan/member/TabState";
import { usePagedList } from "~/fan/usePagedList";
import type { FollowMember, MemberFollow, MemberSocialCounts } from "~/shared";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { DialogSheet } from "~/ui/DialogSheet";
import { StateMessage } from "~/ui/StateMessage";
import { TextLink } from "~/ui/TextLink";
import { MemberFollowButton, type FollowProblem } from "./MemberFollowButton";
import { MemberPhoto } from "./MemberPhoto";
import { ProfileTabs } from "./ProfileParts";

type Tab = "followers" | "following";
const keyOf = (member: FollowMember) => member.profileId;
const named = (label: string, count: number | undefined) => (count === undefined ? label : `${label} · ${count.toLocaleString("en-AU")}`);
const ANSWER_FAILED = "Couldn’t do that. Try again.";
/** What a failed answer says: the server's own words, unless it's the server that failed. */
const answerFailed = (error: unknown) => (error instanceof ApiError && error.status < 500 && error.message ? error.message : ANSWER_FAILED);

/**
 * Followers and Following (App v8 F4): the account's own two lists of members, each with its Follow. People waiting for the
 * account's yes (Privacy, "Anyone can follow me" off) are over the followers: the Figma draws no place for them. Only the
 * account sees who's here. Hosts it follows are in Saved.
 */
export function FollowersScreen({ start }: { start: Tab }) {
  const api = useApiClient();
  const { state: auth } = useAuth();
  const { state: mine } = useMyAccount(auth.status === "signed-in" ? api : null);
  const account = auth.status === "signed-in" ? auth.userId : null;
  const title = (mine.status === "ready" && mine.account.username) || "People";
  return (
    <SettingsScreen title={title}>
      {auth.status === "signed-in" && !auth.emailConfirmed ? (
        <ConfirmEmailState purpose="to see who follows you" />
      ) : api && account ? (
        <Lists key={account} api={api} start={start} />
      ) : null}
    </SettingsScreen>
  );
}

function Lists({ api, start }: { api: ApiClient; start: Tab }) {
  const [tab, setTab] = useState<Tab>(start);
  const [counts, setCounts] = useState<MemberSocialCounts | null>(null);
  const [read, setRead] = useState(0);
  const recount = useCallback(() => setRead((n) => n + 1), []);
  // Read as the page opens, on coming back to it from someone's profile, and after a request is answered.
  useFocusEffect(recount);
  useEffect(() => {
    const controller = new AbortController();
    getSocialCounts(api, controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setCounts(next);
      },
      // The numbers are an extra: without them the tabs are just named.
      () => undefined,
    );
    return () => controller.abort();
  }, [api, read]);
  return (
    <View>
      <View style={styles.tabs}>
        <ProfileTabs
          tall
          tabs={[
            { value: "followers", label: named("Followers", counts?.followerCount) },
            { value: "following", label: named("Following", counts?.followingCount) },
          ]}
          selected={tab}
          onSelect={setTab}
        />
      </View>
      {tab === "followers" && counts && counts.followRequestCount > 0 ? (
        <Requests
          api={api}
          count={counts.followRequestCount}
          onAnswered={recount}
          onDeclinedAll={() => {
            setCounts((now) => now && { ...now, followRequestCount: 0 });
            recount();
          }}
        />
      ) : null}
      <Members key={tab === "followers" ? `followers:${counts?.followerCount ?? ""}` : "following"} api={api} list={tab} />
    </View>
  );
}

function useMembers(api: ApiClient, list: MemberList) {
  const load = useCallback((cursor: string | null, signal: AbortSignal) => getMemberList(api, list, cursor, signal), [api, list]);
  return usePagedList(load, keyOf);
}

function Members({ api, list }: { api: ApiClient; list: Tab }) {
  const { state, reload, loadMore } = useMembers(api, list);
  if (state.status === "loading") return <TabPlaceholder label={list === "followers" ? "Loading your followers" : "Loading who you follow"} />;
  // A server from before members could follow each other, or a page in the way that looks like one.
  if (state.status === "error" && state.missing) {
    return <StateMessage title="Following people isn’t ready yet" body="You can follow hosts now. They’re in Saved." action={{ label: "Try again", onPress: reload }} />;
  }
  if (state.status === "error") {
    return <StateMessage alert title="Couldn’t load this list" body={state.message} action={{ label: "Try again", onPress: reload }} />;
  }
  if (state.items.length === 0 && !state.nextCursor) {
    return list === "followers" ? (
      <StateMessage title="No followers yet" body="People who follow you show up here. Only you can see who they are." />
    ) : (
      <StateMessage title="Not following anyone yet" body="Follow people from Who’s going on an event. Hosts you follow are in Saved." />
    );
  }
  return (
    <View>
      {state.items.map((member) => (
        <MemberRow key={member.profileId} api={api} member={member} />
      ))}
      {state.nextCursor ? <FeedFooter next="button" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} /> : null}
    </View>
  );
}

/** One member: their photo and names (opens their profile), then Follow. Unfollowed, they stay until the list is next read. */
function MemberRow({ api, member }: { api: ApiClient; member: FollowMember }) {
  const router = useRouter();
  const [follow, setFollow] = useState<MemberFollow>(member.follow);
  const [problem, setProblem] = useState<FollowProblem | null>(null);
  return (
    <View>
      <View style={styles.row}>
        <Person member={member} />
        <MemberFollowButton api={api} profileId={member.profileId} name={member.displayName} follow={follow} onChange={setFollow} onProblem={setProblem} />
      </View>
      {problem ? (
        <View>
          <AppText variant="fBodyS" tone="danger">
            {problem.text}
          </AppText>
          {problem.needsProfile ? <TextLink label="Edit profile" onPress={() => router.push("/settings/profile")} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function Person({ member }: { member: FollowMember }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[member.displayName, member.username].filter(Boolean).join(", ")}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={() => router.push({ pathname: "/people/[profileId]", params: { profileId: member.profileId } })}
      style={({ pressed }) => [styles.person, pressed && styles.pressed]}
    >
      <MemberPhoto name={member.displayName} path={member.hasAvatar ? member.avatarThumbUrl : undefined} size={40} />
      <View style={styles.names}>
        <AppText variant="fBodySStrong">{member.displayName}</AppText>
        {member.username ? (
          <AppText variant="fBodyS" tone="muted" numberOfLines={1}>
            {member.username}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function Requests({ api, count, onAnswered, onDeclinedAll }: { api: ApiClient; count: number; onAnswered: () => void; onDeclinedAll: () => void }) {
  const { state, reload, loadMore, remove } = useMembers(api, "requests");
  return (
    <View style={styles.requests}>
      <View style={styles.heading}>
        <AppText variant="fBodyS" tone="muted" accessibilityRole="header" style={styles.headingWords}>
          {`Want to follow you · ${count.toLocaleString("en-AU")}`}
        </AppText>
        {count > 1 ? <DeclineAll api={api} count={count} onDone={onDeclinedAll} /> : null}
      </View>
      {state.status === "loading" ? (
        <TabPlaceholder label="Loading follow requests" />
      ) : state.status === "error" ? (
        <StateMessage alert title="Couldn’t load follow requests" body={state.message} action={{ label: "Try again", onPress: reload }} />
      ) : (
        <>
          {state.items.map((member) => (
            <RequestRow
              key={member.profileId}
              api={api}
              member={member}
              onDone={() => {
                remove(member.profileId);
                onAnswered();
              }}
            />
          ))}
          {state.nextCursor ? <FeedFooter next="button" loadingMore={state.loadingMore} moreError={state.moreError} onLoadMore={loadMore} /> : null}
        </>
      )}
    </View>
  );
}

/** Declines everyone waiting, after asking (our addition: the Figma draws no requests). One request has its own Decline. */
function DeclineAll({ api, count, onDone }: { api: ApiClient; count: number; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const close = () => {
    if (busy) return;
    setAsking(false);
    setFailed(null);
  };
  const decline = () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    declineAllRequests(api).then(
      () => {
        setBusy(false);
        setAsking(false);
        announceQueued("Declined all follow requests");
        onDone();
      },
      (error: unknown) => {
        const text = answerFailed(error);
        AccessibilityInfo.announceForAccessibility(text);
        setBusy(false);
        setFailed(text);
      },
    );
  };
  return (
    <>
      <TextLink role="button" label="Decline all" hint="Declines everyone waiting, after asking" onPress={() => setAsking(true)} />
      <DialogSheet
        visible={asking}
        title={`Decline all ${count.toLocaleString("en-AU")} requests?`}
        body="Everyone waiting is declined. They aren’t told. If they ask again in the next 30 days, you won’t see it."
        secondary={{ label: "Cancel", onPress: close }}
        primary={{ label: "Decline all", hint: "Declines everyone waiting", onPress: decline }}
        dismissLabel="Cancel"
        busyLabel={busy ? "Declining…" : undefined}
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

function RequestRow({ api, member, onDone }: { api: ApiClient; member: FollowMember; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const name = member.displayName;
  const answer = (request: Promise<unknown>, said: string) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    request.then(
      () => {
        announceQueued(said);
        onDone();
      },
      (error: unknown) => {
        // 404: they took it back, so there's nothing left to answer.
        const gone = error instanceof ApiError && error.status === 404;
        const text = gone ? `${name} took their request back.` : answerFailed(error);
        AccessibilityInfo.announceForAccessibility(text);
        if (gone) {
          onDone();
          return;
        }
        setBusy(false);
        setFailed(text);
      },
    );
  };
  return (
    <View>
      <View style={styles.row}>
        <Person member={member} />
        <View style={styles.answers}>
          <Button size="s" hug tight variant="outline" label="Decline" accessibilityLabel={`Decline ${name}`} pending={busy} onPress={() => answer(declineRequest(api, member.profileId), `Declined ${name}`)} />
          <Button size="s" hug tight variant="outlineSignal" label="Approve" accessibilityLabel={`Approve ${name}`} pending={busy} onPress={() => answer(approveRequest(api, member.profileId), `${name} follows you now`)} />
        </View>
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
  // F4: the tabs edge to edge, straight under the header.
  tabs: { marginHorizontal: -space(2), marginTop: -space(1), marginBottom: space(1) },
  requests: { paddingTop: space(1), paddingBottom: space(2), rowGap: space(1) },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", columnGap: space(2) },
  headingWords: { flexShrink: 1 },
  failed: { marginTop: space(1) },
  // A 40 photo in a 56 row, 8 between rows.
  row: { minHeight: 56, marginBottom: space(1), flexDirection: "row", alignItems: "center", columnGap: space(2) },
  person: { flex: 1, flexDirection: "row", alignItems: "center", columnGap: space(2) },
  names: { flex: 1 },
  answers: { flexDirection: "row", columnGap: space(1) },
  pressed: { opacity: 0.7 },
});
