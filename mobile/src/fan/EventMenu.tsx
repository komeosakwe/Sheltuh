import { useState, type RefObject } from "react";
import { AccessibilityInfo, Linking, View, type HostInstance } from "react-native";
import { reportEventHref, SUPPORT_EMAIL, type SheltuhEvent } from "~/shared";
import { AppText } from "~/ui/AppText";
import { siteUrl } from "~/ui/legal";
import { Sheet } from "~/ui/Sheet";
import { calendarUrl } from "./checkout/done-share";
import { MenuRow } from "./MenuRow";
import { LINK_FAILED_MESSAGE, openInAppBrowser } from "./open-link";

export const REPORT_FAILED = `Couldn’t open your email app. Write to ${SUPPORT_EMAIL}.`;

/**
 * The event page's ⋯ menu (App v8 E1's top right): Add to calendar (the site's calendar file, as the checkout's
 * "You're going" page has) until the event is over, and Report this event. A report is an email to Sheltüh, as on the
 * website: there's no API for the Figma's form (H9). Each opens over the sheet, which closes once it's back.
 */
export function EventMenu({
  visible,
  event,
  ended,
  onClose,
  returnFocusTo,
}: {
  visible: boolean;
  event: Pick<SheltuhEvent, "slug" | "title">;
  ended: boolean;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const close = () => {
    setFailed(null);
    onClose();
  };
  const run = (open: () => Promise<unknown>, failure: string) => {
    setFailed(null);
    open().then(close, () => {
      setFailed(failure);
      AccessibilityInfo.announceForAccessibility(failure);
    });
  };
  return (
    <Sheet menu visible={visible} title={`More about ${event.title}`} onClose={close} returnFocusTo={returnFocusTo}>
      <View>
        {ended ? null : (
          <MenuRow title="Add to calendar" icon="calendar" role="button" hint="Opens the event’s calendar file" onPress={() => run(() => openInAppBrowser(calendarUrl(event.slug)), LINK_FAILED_MESSAGE)} />
        )}
        <MenuRow
          title="Report this event"
          icon="flag"
          role="button"
          hint="Opens an email to Sheltüh"
          onPress={() => run(() => Linking.openURL(reportEventHref(event.title, event.slug, siteUrl(""), SUPPORT_EMAIL)), REPORT_FAILED)}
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
