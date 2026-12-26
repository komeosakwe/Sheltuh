import { StyleSheet, View } from "react-native";
import type { HostProfile } from "~/api/events";
import type { SheltuhEvent } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { HostLogo } from "./HostLogo";
import { hostLinks } from "./HostProfile";
import { countLabel } from "./HostSections";
import { LinkRows } from "./LinkRows";

/** From the host's public profile, once it's read: their followers (null below 10, as the API says). */
export type HostFacts = Pick<HostProfile, "followerCount">;

interface Props {
  event: Pick<SheltuhEvent, "organiserName" | "organiserBio" | "organiserWebsiteUrl" | "organiserSocialLinks">;
  logoUri: string | undefined;
  facts: HostFacts | null;
  /** Their page; absent when the event has no host id. */
  onOpen?: () => void;
}

/**
 * More about the host, last on the page (the web's Organiser card, components/events/EventHost.tsx): their name with
 * their followers and "✓ Checked" (every host with a public profile was approved by a person), their bio, their
 * social profiles and website, and View profile. Follow is on the host row under the title. Only when they've written
 * a bio or added a link: the host row says the rest already.
 */
export function EventHost({ event, logoUri, facts, onOpen }: Props) {
  const name = event.organiserName.trim();
  const bio = event.organiserBio?.trim() ?? "";
  const links = hostLinks({ websiteUrl: event.organiserWebsiteUrl, socialLinks: event.organiserSocialLinks ?? {} });
  if (!name || (!bio && links.length === 0)) return null;
  const followers = facts && typeof facts.followerCount === "number" ? countLabel(facts.followerCount, "follower", "followers") : null;
  return (
    <View testID="event-host" style={styles.section}>
      <AppText variant="fTitleAbout" accessibilityRole="header">
        Host
      </AppText>
      <View style={styles.who}>
        <HostLogo name={name} uri={logoUri} size={40} />
        <View style={styles.name}>
          <AppText variant="fBodyMStrong">{name}</AppText>
          {facts ? (
            <AppText variant="fMono" tone="muted" accessibilityLabel={[followers, "Checked"].filter(Boolean).join(", ")}>
              {[followers, "✓\u00a0Checked"].filter(Boolean).join(" · ")}
            </AppText>
          ) : null}
        </View>
      </View>
      {bio ? <AppText variant="fBodyS">{bio}</AppText> : null}
      {links.length > 0 ? <LinkRows links={links} /> : null}
      {onOpen ? <Button hug="start" size="m" variant="outline" label="View profile" accessibilityLabel={`View profile of ${name}`} onPress={onOpen} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(2) },
  who: { flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  name: { flex: 1, rowGap: 2 },
});
