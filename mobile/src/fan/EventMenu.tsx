import { useRouter } from "expo-router";
import { useState, type RefObject } from "react";
import { AccessibilityInfo, View, type HostInstance } from "react-native";
import type { SheltuhEvent } from "~/shared";
import { AppText } from "~/ui/AppText";
import { Sheet } from "~/ui/Sheet";
import { calendarUrl } from "./checkout/done-share";
import { MenuRow } from "./MenuRow";
import { LINK_FAILED_MESSAGE, openInAppBrowser } from "./open-link";
import { peopleStore } from "./people/people-store";

/**
 * The event page's ⋯ menu (App v8 E1's top right): Add to calendar (the site's calendar file, as the checkout's
 * "You're going" page has) until the event is over (it opens over the sheet, which closes once it's back), and Report
 * this event, its own page (H9).
 */
export function EventMenu({
  visible,
  event,
  ended,
  onClose,
  returnFocusTo,
}: {
  visible: boolean;
  event: Pick<SheltuhEvent, "id" | "slug" | "title">;
  ended: boolean;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(null);
  const close = () => {
    setFailed(null);
    onClose();
  };
  const addToCalendar = () => {
    setFailed(null);
    openInAppBrowser(calendarUrl(event.slug)).then(close, () => {
      setFailed(LINK_FAILED_MESSAGE);
      AccessibilityInfo.announceForAccessibility(LINK_FAILED_MESSAGE);
    });
  };
  return (
    <Sheet menu visible={visible} title={`More about ${event.title}`} onClose={close} returnFocusTo={returnFocusTo}>
      <View>
        {ended ? null : (
          <MenuRow title="Add to calendar" icon="calendar" role="button" hint="Opens the event’s calendar file" onPress={addToCalendar} />
        )}
        <MenuRow
          title="Report this event"
          icon="flag"
          onPress={() => {
            peopleStore.reportOn({ event: { eventId: event.id, slug: event.slug, title: event.title } });
            close();
            router.push("/people/report");
          }}
        />
        {failed ? (
          <AppText variant="fBodyS" tone="danger" selectable>
            {failed}
          </AppText>
        ) : null}
      </View>
    </Sheet>
  );
}
