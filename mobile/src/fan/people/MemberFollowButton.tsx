import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { errorCode, followMember, unfollowMember } from "~/api/social";
import type { MemberFollow } from "~/shared";
import { announceQueued } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { DialogSheet } from "~/ui/DialogSheet";

const FOLLOW_FAILED = "Couldn’t change that. Try again.";

/** What stopped a follow: its words, and whether the way on is the account's own profile (none yet, or hidden). */
export interface FollowProblem {
  text: string;
  needsProfile: boolean;
}

export function followProblem(error: unknown): FollowProblem {
  const code = errorCode(error);
  const known = error instanceof ApiError && error.message && (error.status < 500 || code !== null);
  return { text: known ? error.message : FOLLOW_FAILED, needsProfile: code === "no_profile" || code === "profile_hidden" };
}

/** Follow's word (App v8 F4, U1): what it is now, or what a tap does. */
export function followLabel({ status, followsYou }: MemberFollow): string {
  if (status === "following") return "Following";
  if (status === "requested") return "Requested";
  return followsYou ? "Follow back" : "Follow";
}

/**
 * Follow for another member (App v8 U1's and F4's 32 button). Following asks first, since following again may need
 * their approval; taking a request back doesn't. The answer goes to `onChange`, what went wrong to `onProblem`.
 */
export function MemberFollowButton({
  api,
  profileId,
  name,
  follow,
  onChange,
  onProblem,
}: {
  api: ApiClient;
  profileId: string;
  name: string;
  follow: MemberFollow;
  onChange: (follow: MemberFollow) => void;
  onProblem: (problem: FollowProblem | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const first = name.split(" ")[0] || name;
  const label = followLabel(follow);
  const send = (request: Promise<MemberFollow>, said: (now: MemberFollow) => string) => {
    setBusy(true);
    onProblem(null);
    request.then(
      (now) => {
        announceQueued(said(now));
        if (!mounted.current) return;
        setBusy(false);
        setAsking(false);
        onChange(now);
      },
      (error: unknown) => {
        const problem = followProblem(error);
        AccessibilityInfo.announceForAccessibility(problem.text);
        if (!mounted.current) return;
        setBusy(false);
        setAsking(false);
        onProblem(problem);
      },
    );
  };
  const stop = (said: string) => send(unfollowMember(api, profileId).then(() => ({ ...follow, status: "none" as const })), () => said);
  const press = () => {
    if (busy) return;
    if (follow.status === "following") setAsking(true);
    else if (follow.status === "requested") stop(`Took back your request to follow ${name}`);
    else send(followMember(api, profileId), (now) => (now.status === "requested" ? `Asked to follow ${name}` : `Following ${name}`));
  };
  return (
    <>
      <Button
        size="s"
        hug
        variant={follow.status === "none" ? "outlineSignal" : "outline"}
        label={label}
        accessibilityLabel={`${label} ${name}`}
        hint={follow.status === "following" ? "Unfollows, after asking" : follow.status === "requested" ? "Takes your request back" : undefined}
        pending={busy}
        onPress={press}
      />
      <DialogSheet
        visible={asking}
        title={`Unfollow ${first}?`}
        body={`They aren’t told. If ${first} approves followers, you’d have to ask again.`}
        secondary={{ label: "Cancel", onPress: () => setAsking(false) }}
        primary={{ label: "Unfollow", hint: `Unfollows ${name}`, onPress: () => stop(`Unfollowed ${name}`) }}
        dismissLabel="Cancel"
        busyLabel={busy ? "Unfollowing…" : undefined}
        onDismiss={() => {
          if (!busy) setAsking(false);
        }}
      />
    </>
  );
}
