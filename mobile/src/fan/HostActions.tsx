import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { useAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { FollowButton } from "./FollowButton";
import { useLargeText } from "./large-text";
import { useMember } from "./member/MemberProvider";

interface Props {
  organiserId: string;
  displayName: string;
  onShare: () => void;
  /** The last action's failure (Share wouldn't open), said under the pair until the next tap. */
  error: string | null;
  onAction: () => void;
}

/**
 * The host page's actions (docs/design/app-fan-b1.md §6.6, F5): the orange Follow and an outline Share side by side
 * (stacked when they don't fit, and full width at large text), Follow first. On the account's own host page Follow is hidden and Share hugs the
 * left. A failure shows 8 under the pair.
 */
export function HostActions({ organiserId, displayName, onShare, error, onAction }: Props) {
  const member = useMember();
  const own = member.ownOrganiserId === organiserId;
  const large = useLargeText();
  useAnnouncement(error);
  const share = () => {
    onAction();
    onShare();
  };
  return (
    <View>
      {own ? (
        <Button hug="start" variant="outline" icon="share" label="Share" accessibilityLabel={`Share ${displayName}`} onPress={share} />
      ) : (
        <ButtonPair>
          <FollowButton variant="button" stacked={large} organiserId={organiserId} hostName={displayName} onPress={onAction} />
          <Button paired={large ? "full" : true} variant="outline" icon="share" label="Share" accessibilityLabel={`Share ${displayName}`} onPress={share} />
        </ButtonPair>
      )}
      {error ? (
        // Said once, by useAnnouncement above (not a role alert too).
        <AppText variant="bodyS" tone="danger" style={styles.error}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  error: { marginTop: space(1) },
});
