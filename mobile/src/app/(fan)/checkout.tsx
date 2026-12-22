import { Stack } from "expo-router";
import { CheckoutScreen } from "~/fan/checkout/CheckoutScreen";
import { useReducedMotion } from "~/ui/useReducedMotion";

/**
 * The native checkout (docs/design/app-fan-b4.md §6.2): a full-screen modal with no swipe to dismiss (its Close and
 * Android back are the only ways out, and neither works while the order is being made or Stripe's sheet is up). No
 * params: the event page's draft is held in memory (src/fan/checkout/checkout-draft.ts), and the order id never
 * leaves the screen.
 */
export default function CheckoutRoute() {
  const reducedMotion = useReducedMotion();
  return (
    <>
      <Stack.Screen options={{ presentation: "fullScreenModal", gestureEnabled: false, ...(reducedMotion ? { animation: "none" as const } : {}) }} />
      <CheckoutScreen />
    </>
  );
}
