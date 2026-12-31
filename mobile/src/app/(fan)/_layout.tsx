import { Stack, usePathname, useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { useAuth } from "~/auth/AuthProvider";
import { PendingPaymentCheck } from "~/fan/checkout/PendingPaymentCheck";
import { MemberProvider } from "~/fan/member/MemberProvider";
import { canBrowse, setGateOpen, takePendingLink } from "~/fan/sign-in-first";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { useReducedMotion } from "~/ui/useReducedMotion";

/** The event page's push: from the right on both platforms (see the screen below). */
const EVENT_PUSH = { animation: "ios_from_right" } as const;

/** The tabs open first; an event or a host is pushed over them. */
export const unstable_settings = { anchor: "(tabs)" };

/**
 * The fan side: always dark, whatever the phone's theme (docs/design/app-fan-b1.md §2). Sign-in first (App v8: "No
 * browsing without an account"): until an account is in, only A1 Welcome and the account screens are there, and any
 * other page (a link, Back past them) goes to Welcome; once one is in, Welcome goes and the map shows, then the page
 * a link asked for while they were shut (src/fan/sign-in-first.ts). Stack pushes and pops use the platform's
 * animation (an event page's from the right on Android too), none under Reduce Motion.
 */
export default function FanLayout() {
  const reducedMotion = useReducedMotion();
  const { state } = useAuth();
  const open = canBrowse(state.status);
  const router = useRouter();
  // Where the fan is as the screens open (the kept link isn't opened over itself).
  const pathname = usePathname();
  const where = useRef(pathname);
  useEffect(() => {
    where.current = pathname;
  }, [pathname]);
  useEffect(() => {
    setGateOpen(open);
    if (!open) return;
    const link = takePendingLink();
    if (link && link !== where.current) router.push(link);
    // Gone (the app closing): shut, so a link meanwhile waits for the next sign-in.
    return () => setGateOpen(false);
  }, [open, router]);
  return (
    <PaletteScope palette={dark}>
      <MemberProvider>
        <PendingPaymentCheck />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: dark.background },
            ...(reducedMotion ? { animation: "none" as const } : {}),
          }}
        >
          <Stack.Protected guard={open} redirectTo="welcome">
            <Stack.Screen name="(tabs)" />
            {/* A card to its event page: pushed from the right (the owner's 12 D), the platform's own push. iOS's
                default already is; on Android it's react-native-screens' iOS-style push (the page in from the right
                as the list moves a third left) rather than Android's fade-through. None under Reduce Motion. */}
            <Stack.Screen name="events/[slug]" options={reducedMotion ? undefined : EVENT_PUSH} />
            <Stack.Screen name="organisers/[organiserId]" />
            <Stack.Screen name="tickets/index" />
            <Stack.Screen name="tickets/view" />
            {/* Me's ⋯ menu. */}
            <Stack.Screen name="settings/account" />
            <Stack.Screen name="settings/profile" />
            <Stack.Screen name="settings/privacy" />
            <Stack.Screen name="settings/blocked" />
            <Stack.Screen name="settings/help" />
            <Stack.Screen name="settings/password" />
            {/* Who's going, and the people on it. */}
            <Stack.Screen name="people/[profileId]" />
            <Stack.Screen name="people/report" />
            <Stack.Screen name="people/followers" />
            {/* A seated event's seat picker (the event page's Choose seats, or a link to the web's seat page). */}
            <Stack.Screen name="seats/[slug]" />
            {/* The app's own checkout: a full-screen modal over the event (its options are the route's own). One at a
                time: a second push brings the open one forward rather than stacking another (checkout-draft.ts). */}
            <Stack.Screen name="checkout" dangerouslySingular />
          </Stack.Protected>
          <Stack.Protected guard={!open}>
            {/* Nothing under it to swipe back to. */}
            <Stack.Screen name="welcome" options={{ gestureEnabled: false }} />
          </Stack.Protected>
        </Stack>
      </MemberProvider>
    </PaletteScope>
  );
}
