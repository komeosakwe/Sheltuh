import type { Href } from "expo-router";
import type { RefObject } from "react";
import type { HostInstance } from "react-native";
import { MenuRow } from "~/fan/MenuRow";
import { Sheet } from "~/ui/Sheet";

/**
 * Me's ⋯ menu (App v8 F1b), row for row but Notifications: there are none to choose between yet (no API). Each row
 * closes the sheet first: what it opens would be under the sheet's Modal.
 */
export function MeMenu({
  visible,
  onClose,
  onOpen,
  hostStatus,
  onShare,
  onLogOut,
  returnFocusTo,
}: {
  visible: boolean;
  onClose: () => void;
  onOpen: (href: Href) => void;
  /** Where the host application stands, beside Host on Sheltüh (HO5). */
  hostStatus?: string;
  /** Shares the profile's link, or null while there's none to share (no profile, or it's hidden): Edit profile instead. */
  onShare: (() => void) | null;
  onLogOut: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  const then = (act: () => void) => () => {
    onClose();
    act();
  };
  const to = (href: Href) => then(() => onOpen(href));
  return (
    <Sheet menu visible={visible} title="Your account" onClose={onClose} returnFocusTo={returnFocusTo}>
      <MenuRow title="Edit profile" icon="edit" onPress={to("/settings/profile")} />
      <MenuRow
        title="Share profile"
        icon="share"
        role={onShare ? "button" : "link"}
        hint={onShare ? undefined : "Turn on Show my profile first, in Edit profile"}
        onPress={onShare ? then(onShare) : to("/settings/profile")}
      />
      <MenuRow title="Host on Sheltüh" icon="host" badge={hostStatus} onPress={to("/post")} />
      <MenuRow title="Account" icon="account" onPress={to("/settings/account")} />
      <MenuRow title="Privacy" icon="privacy" onPress={to("/settings/privacy")} />
      <MenuRow title="Help" icon="help" onPress={to("/settings/help")} />
      <MenuRow title="Log out" icon="logOut" role="button" onPress={then(onLogOut)} />
    </Sheet>
  );
}
