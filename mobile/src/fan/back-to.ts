import { useNavigation, useRouter } from "expo-router";
import { useCallback } from "react";

/**
 * `backTo(route, params)`: goes back, and says true, when the screen right under this one in its stack is `route`
 * (the stack's name for it, e.g. "organisers/[organiserId]") with these params; false otherwise, for the caller to
 * push. An event and its host link to each other, so pushing every time would stack them without end (event → host →
 * the same event → …), each Back undoing one step.
 */
export function useBackTo(): (route: string, params: Readonly<Record<string, string>>) => boolean {
  const router = useRouter();
  const navigation = useNavigation();
  return useCallback(
    (route, params) => {
      const state = navigation.getState();
      const below = state && state.index > 0 ? state.routes[state.index - 1] : undefined;
      if (!below || below.name !== route) return false;
      const belowParams: object = below.params ?? {};
      const matches = Object.entries(params).every(([key, value]) => key in belowParams && Reflect.get(belowParams, key) === value);
      if (!matches) return false;
      router.back();
      return true;
    },
    [navigation, router],
  );
}
