import { StyleSheet, View } from "react-native";
import { isUuid } from "~/api/ids";
import {
  categoryLabel,
  eventZone,
  formatEventPageLastEntry,
  formatEventPageWhen,
  hasEnded,
  venueLines,
  zoneLabel,
  type SheltuhEvent,
} from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { AboutText } from "./AboutText";
import { EventTags, stateTags } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { factColor } from "./fact-tone";
import { GoingCount } from "./GoingCount";
import { GoodToKnow, goodToKnowRows } from "./GoodToKnow";
import { HostedBy } from "./HostedBy";
import { LocationCard, venueLocation } from "./LocationSheet";
import { TicketList } from "./TicketList";

interface Props {
  event: SheltuhEvent;
  /** The API client's assetUrl: same-origin paths only, anything else is dropped. */
  assetUrl: (path: string | undefined) => string | undefined;
  now: Date;
  /** "{n} going", or null for no line. */
  going: number | null;
  onHost: (organiserId: string) => void;
}

/**
 * The event page's content (docs/design/app-fan-b1.md §6.3, frames B1 and F1), top to bottom as it's read: the
 * photo, tags, title, Hosted by, the facts, how many are going, About, Good to know, Tickets and Location.
 */
export function EventDetails({ event, assetUrl, now, going, onHost }: Props) {
  const palette = usePalette();
  const look = useFanLook();
  const zone = eventZone(event.timeZone);
  const ended = hasEnded(event, now);
  const venue = venueLines(event);
  const location = venueLocation(event);
  const hostId = event.organiserId && isUuid(event.organiserId) ? event.organiserId : null;
  const description = event.description.trim();
  return (
    <>
      <EventImage event={event} uri={assetUrl(event.imageUrl)} aspect={4 / 3} radius={radius.card} dimmed={ended || event.soldOut === true} />
      <View style={styles.tags} accessible accessibilityLabel={[categoryLabel(event), ...stateTags(event, now)].join(", ")}>
        <EventTags event={event} now={now} />
      </View>
      <AppText variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
        {event.title}
      </AppText>
      {hostId ? (
        <View style={styles.host}>
          <HostedBy name={event.organiserName} logoUri={assetUrl(event.organiserLogoThumbUrl)} onPress={() => onHost(hostId)} />
        </View>
      ) : null}
      <View style={styles.facts}>
        <AppText variant="metaM" style={{ color: factColor(look, palette) }}>
          {formatEventPageWhen(event.startsAt, event.endsAt, zone)}
        </AppText>
        <AppText variant="metaM" tone="muted">
          {zoneLabel(zone, event.startsAt, event.state)}
        </AppText>
        {venue.first ? (
          <AppText variant="metaM" tone="muted">
            {venue.first}
          </AppText>
        ) : null}
        {venue.second ? (
          <AppText variant="metaM" tone="muted">
            {venue.second}
          </AppText>
        ) : null}
        {event.lastEntryAt ? (
          <AppText variant="metaM" tone="muted">
            {`Last entry ${formatEventPageLastEntry(event.lastEntryAt, event.startsAt, event.endsAt, zone)}`}
          </AppText>
        ) : null}
      </View>
      {going !== null ? (
        <View style={styles.going}>
          <GoingCount count={going} />
        </View>
      ) : null}
      {description ? (
        <View style={styles.section}>
          <AppText variant="heading" accessibilityRole="header" style={styles.sectionHead}>
            About
          </AppText>
          <AboutText text={event.description} />
        </View>
      ) : null}
      {goodToKnowRows(event, now).length > 0 ? (
        <View style={styles.section}>
          <GoodToKnow event={event} now={now} />
        </View>
      ) : null}
      <View style={styles.section}>
        <TicketList event={event} now={now} />
      </View>
      {location ? (
        <View style={styles.section}>
          <LocationCard location={location} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  tags: { marginTop: space(3) },
  title: { marginTop: space(1.5) },
  host: { marginTop: space(2) },
  facts: { marginTop: space(2), rowGap: space(0.5) },
  going: { marginTop: space(1.5) },
  section: { marginTop: space(4) },
  sectionHead: { marginBottom: space(1.5) },
});
