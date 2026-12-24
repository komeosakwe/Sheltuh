import type { ReactNode } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthContext, type AuthContextValue, type AuthState } from "~/auth/AuthProvider";
import { MemberProvider } from "~/fan/member/MemberProvider";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeAuth } from "./fake-auth";

export const SIGNED_OUT: AuthState = { status: "signed-out" };
export const SIGNED_IN: AuthState = { status: "signed-in", userId: "fan-1", email: "fan@example.com", isAdmin: false, emailConfirmed: true };

/** A phone `width` wide (390 by default), with an iPhone's insets. */
export function metrics(width = 390) {
  return { frame: { x: 0, y: 0, width, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
}

/**
 * The fan side's providers around `children`, as (fan)/_layout.tsx mounts them: the dark palette and the account's
 * MemberProvider (its calls through the mocked useApiClient), signed out unless `auth` says otherwise, inside
 * Gesture Handler's root as the app's root layout has it. The test file mocks expo-router and ~/api/useApiClient.
 */
export function FanProviders({ auth = fakeAuth(SIGNED_OUT), width, children }: { auth?: AuthContextValue; width?: number; children: ReactNode }) {
  return (
    <GestureHandlerRootView>
    <SafeAreaProvider initialMetrics={metrics(width)}>
      <AuthContext.Provider value={auth}>
        <PaletteScope palette={dark}>
          <MemberProvider>{children}</MemberProvider>
        </PaletteScope>
      </AuthContext.Provider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
