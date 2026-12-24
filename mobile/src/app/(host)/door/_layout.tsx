import { Stack } from "expo-router";
import { OfflineDoorProvider } from "~/door/offline/OfflineDoorProvider";
import { PaletteScope } from "~/theme/palette";
import { door } from "~/theme/tokens";

/**
 * The door's screens are ink, whatever the phone's theme (the web's `[data-door]`): kind to a dark venue. They
 * share the signed-in account's Offline door (claimed for the account as it mounts, syncing in the background).
 */
export default function DoorLayout() {
  return (
    <OfflineDoorProvider>
      <PaletteScope palette={door}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: door.background } }} />
      </PaletteScope>
    </OfflineDoorProvider>
  );
}
