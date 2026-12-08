import { Stack } from "expo-router";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { useReducedMotion } from "~/ui/useReducedMotion";

/** The tabs open first; an event (and, from B1.2, a host) is pushed over them. */
export const unstable_settings = { anchor: "(tabs)" };

/**
 * The fan side: always dark, whatever the phone's theme (docs/design/app-fan-b1.md §2). Never behind the door's
 * sign-in. Stack pushes and pops use the platform's animation, none under Reduce Motion.
 */
export default function FanLayout() {
  const reducedMotion = useReducedMotion();
  return (
    <PaletteScope palette={dark}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: dark.background },
          ...(reducedMotion ? { animation: "none" as const } : {}),
        }}
      />
    </PaletteScope>
  );
}
