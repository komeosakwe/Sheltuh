import type { Href } from "expo-router";
import type { RefObject } from "react";
import { View, type HostInstance } from "react-native";
import { MenuRow } from "~/fan/MenuRow";
import type { IconName } from "~/ui/Icon";
import { Sheet } from "~/ui/Sheet";

const ROWS: readonly { title: string; href: Href; icon: IconName }[] = [
  { title: "Edit profile", href: "/settings/profile", icon: "edit" },
  { title: "Host on Sheltüh", href: "/post", icon: "host" },
  { title: "Account", href: "/settings/account", icon: "account" },
  { title: "Privacy", href: "/settings/privacy", icon: "privacy" },
  { title: "Help", href: "/settings/help", icon: "help" },
];

/**
 * Me's ⋯ menu (App v8 F1b), as far as the API goes: no Notifications (there are none yet). Sign out stays on Me
 * itself, with its own question.
 */
export function MeMenu({
  visible,
  onClose,
  onOpen,
  returnFocusTo,
}: {
  visible: boolean;
  onClose: () => void;
  onOpen: (href: Href) => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}) {
  return (
    <Sheet visible={visible} title="Your account" onClose={onClose} returnFocusTo={returnFocusTo}>
      <View>
        {ROWS.map((row, index) => (
          <MenuRow
            key={row.title}
            title={row.title}
            icon={row.icon}
            last={index === ROWS.length - 1}
            onPress={() => {
              // The page opens under this sheet's Modal: the sheet closes first.
              onClose();
              onOpen(row.href);
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}
