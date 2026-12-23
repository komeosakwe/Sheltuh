import { useRef } from "react";
import { Pressable, StyleSheet, type PressableInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { textActionLook } from "~/ui/fan-look";
import { FollowTick } from "./FollowTick";
import { useMember } from "./member/MemberProvider";
import { waitingOnIds } from "./SaveButton";

interface Props {
  organiserId: string;
  /** The host's name, in its accessible name ("Follow Here & Now Collective"). */
  hostName: string;
  /** "text": the feed's host row (orange words where they read at 4.5:1); "button": the host page's pair. */
  /** `small`: App v8's S (32) outline button (Followed hosts). */
  /** `event`: the same in the event page's host row, closing down to a tick once followed (FollowTick). */
  /** "bar": the ended event's bar (App v8 G1): "Follow host" in orange, closing to a tick too. */
  variant: "text" | "button" | "small" | "event" | "bar";
  /** Before the toggle (an item clears its last error). */
  onPress?: () => void;
  /** "button" only: its pair stacked full width (large text, §5.8). */
  stacked?: boolean;
}

/**
 * Follow (docs/design/app-fan-b1.md §5.11): one state machine, two looks. "Follow" / "Following", named "Follow
 * {host}" / "Following {host}" (the visible word first, WCAG 2.5.3), "Following" hinted "Unfollows". Signed out, a
 * tap opens the sign-in prompt; signed in it flips at once (MemberProvider), which says "Following {host}" or
 * "Unfollowed {host}" once the server agrees (once, however many Follows for the host are on screen). Busy until the
 * followed hosts are read, unless that read failed (taps still work: the API is idempotent). Hidden on the
 * account's own host.
 */
export function FollowButton({ organiserId, hostName, variant, onPress, stacked = false }: Props) {
  const member = useMember();
  const palette = usePalette();
  const look = useFanLook();
  const self = useRef<PressableInstance>(null);
  const following = member.isFollowing(organiserId);
  const pending = member.isPending("follow", organiserId);
  if (member.ownOrganiserId === organiserId) return null;

  const busy = pending || waitingOnIds(member);
  const label = following ? `Following ${hostName}` : `Follow ${hostName}`;
  const hint = following ? "Unfollows" : undefined;
  const press = () => {
    onPress?.();
    member.toggleFollow(organiserId, self, hostName);
  };

  if (variant === "small") {
    return (
      <Button
        ref={self}
        size="s"
        hug
        variant={following ? "outline" : "outlineSignal"}
        icon={following ? "check" : undefined}
        label={following ? "Following" : "Follow"}
        accessibilityLabel={label}
        hint={hint}
        pending={busy}
        onPress={press}
      />
    );
  }

  if (variant === "event" || variant === "bar") {
    return (
      <FollowTick
        ref={self}
        size={variant === "bar" ? "l" : "s"}
        words={variant === "bar" ? "Follow host" : "Follow"}
        following={following}
        accessibilityLabel={label}
        hint={hint}
        pending={busy}
        onPress={press}
      />
    );
  }

  if (variant === "button") {
    return (
      <Button
        ref={self}
        paired={stacked ? "full" : true}
        variant={following ? "outline" : "signal"}
        icon={following ? "check" : undefined}
        label={following ? "Following" : "Follow"}
        accessibilityLabel={label}
        hint={hint}
        pending={busy}
        onPress={press}
      />
    );
  }

  const action = textActionLook(look, palette);
  return (
    <Pressable
      ref={self}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ busy }}
      onPress={press}
      hitSlop={TEXT_SLOP}
      style={({ pressed }) => [styles.text, pressed && { backgroundColor: palette.hover }]}
    >
      <AppText
        variant="fBodySStrong"
        style={
          following
            ? { color: palette.muted }
            : { color: action.color, textDecorationLine: action.underline ? "underline" : "none" }
        }
      >
        {following ? "Following" : "Follow"}
      </AppText>
    </Pressable>
  );
}

/** The text Follow sits flush (App v8), its touch area grown to 48. */
const TEXT_SLOP = { top: 14, bottom: 14, left: 12, right: 12 };

const styles = StyleSheet.create({
  text: {
    minHeight: 20,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
  },
});
