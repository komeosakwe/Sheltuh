import { Stack } from "expo-router";
import { PaletteScope } from "~/theme/palette";
import { door } from "~/theme/tokens";

/** The door's screens are ink, whatever the phone's theme (the web's `[data-door]`): kind to a dark venue. */
export default function DoorLayout() {
  return (
    <PaletteScope palette={door}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: door.background } }} />
    </PaletteScope>
  );
}
