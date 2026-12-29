import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { ApiClient } from "~/api/client";
import type { SheltuhEvent } from "~/shared";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { CardActions } from "./CardActions";
import { feedGoingCount } from "./card-labels";
import { EventCard } from "./EventCard";
import { HostRow } from "./HostRow";
import { SHARE_FAILED_MESSAGE, shareEvent } from "./share";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  logoUri: string | undefined;
  now: Date;
  /** The site's origin, for Share's public address. */
  origin: string;
  /** For counting a share (none: not counted). */
  api?: ApiClient | null;
  onOpen: () => void;
  onHost: (organiserId: string) => void;
}

/**
 * A feed item (docs/design/app-fan-b1.md §5.5): three sibling blocks, never one control inside another: the host row
 * (link, Follow), the card (one link), the action row (Save, Share). Focus and reading order: host link, Follow,
 * card, Save, Share. A Share that won't open is said under the row, until the next tap in the item.
 */
export function FeedItem({ event, imageUri, logoUri, now, origin, api = null, onOpen, onHost }: Props) {
  const [error, setError] = useState<string | null>(null);
  const clear = () => setError(null);
  const organiserId = event.organiserId;
  const hostName = event.organiserName.trim();
  return (
    <View>
      {organiserId && hostName ? (
        <HostRow organiserId={organiserId} name={hostName} suburb={event.suburb} logoUri={logoUri} onOpen={() => onHost(organiserId)} onAction={clear} />
      ) : null}
      <EventCard
        event={event}
        imageUri={imageUri}
        now={now}
        onPress={() => {
          clear();
          onOpen();
        }}
      />
      <CardActions
        eventId={event.id}
        title={event.title}
        goingCount={feedGoingCount(event)}
        onAction={clear}
        onShare={() => {
          shareEvent(api, event, origin).catch(() => setError(SHARE_FAILED_MESSAGE));
        }}
      />
      {error ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.error}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  error: { marginTop: space(0.5), paddingHorizontal: space(1) },
});
