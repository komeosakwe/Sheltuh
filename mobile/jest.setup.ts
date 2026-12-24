// Tests read the public env as a dev build would; no test talks to a real server.
process.env.EXPO_PUBLIC_API_ORIGIN ??= "https://sheltuh.example";
process.env.EXPO_PUBLIC_SUPABASE_URL ??= "https://project.supabase.example";
process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";

// NetInfo's own Jest mock (online, reachable): its native module isn't in Jest. Tests that need it offline mock it.
jest.mock("@react-native-community/netinfo", () => jest.requireActual("@react-native-community/netinfo/jest/netinfo-mock.js"));

// Reanimated runs on the phone's UI thread, which Jest doesn't have: its own mocks (Reanimated's sets a shared
// value at once, so an animation is already at its end). In Jest, Reanimated 4.7's entry loads its native
// initializer, which throws under the JS stand-in; its plain one does the same set-up without that.
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));
jest.mock("react-native-reanimated/src/initializers", () => jest.requireActual("react-native-reanimated/src/initializers.ts"));
// On a phone a worklet (an animated style, a derived value) runs on the UI thread, where a plain JS function it
// captures can't be called: Worklets reports that as a fatal error, and in Expo Go the app closes at launch. Jest runs
// worklets on the JS thread, where the call just works, so the mock's hooks check it: every function a worklet
// captures must be a worklet itself (it carries the Babel plugin's __workletHash).
jest.mock("react-native-reanimated", () => {
  const mock = jest.requireActual<typeof import("react-native-reanimated")>("react-native-reanimated/mock");
  const workletSafe = <Hook extends (...args: never[]) => unknown>(name: string, hook: Hook): Hook =>
    ((...args: Parameters<Hook>) => {
      const worklet = args[0] as unknown as { __closure?: unknown[] | Record<string, unknown> };
      const captured = worklet.__closure ? Object.values(worklet.__closure) : [];
      for (const value of captured) {
        if (typeof value === "function" && !("__workletHash" in value)) {
          throw new Error(`${name}'s worklet calls a plain function (${value.name || "anonymous"}): mark it "worklet", or work it out outside.`);
        }
      }
      return hook(...args);
    }) as Hook;
  return {
    ...mock,
    useAnimatedStyle: workletSafe("useAnimatedStyle", mock.useAnimatedStyle),
    useDerivedValue: workletSafe("useDerivedValue", mock.useDerivedValue),
  };
});

// react-native-maps draws with the phone's own map, which Jest doesn't have: a pressable stand-in (press testID
// "event-map" for a tap on the map), markers as buttons, `mockAnimateToRegion` recording where the map was asked to
// move and `mockMoveMap(region)` as if the person had panned there; its `showsUserLocation` is on the stand-in's props.
jest.mock("react-native-maps", () => {
  const React: typeof import("react") = jest.requireActual("react");
  const { Pressable }: typeof import("react-native") = jest.requireActual("react-native");
  const mockAnimateToRegion = jest.fn();
  let mockRegionChanged: ((region: unknown) => void) | undefined;
  const mockMoveMap = (region: unknown) => mockRegionChanged?.(region);
  interface MockMapProps {
    testID?: string;
    children?: import("react").ReactNode;
    onPress?: (event: { nativeEvent: { action: string } }) => void;
    onRegionChangeComplete?: (region: unknown) => void;
    showsUserLocation?: boolean;
    ref?: import("react").Ref<{ animateToRegion: typeof mockAnimateToRegion }>;
  }
  function MapView({ testID, children, onPress, onRegionChangeComplete, showsUserLocation, ref }: MockMapProps) {
    React.useImperativeHandle(ref, () => ({ animateToRegion: mockAnimateToRegion }));
    mockRegionChanged = onRegionChangeComplete;
    // `showsUserLocation` rides along on the stand-in's props for tests to read (the person's dot).
    const passed: Record<string, unknown> = { showsUserLocation };
    return React.createElement(
      Pressable,
      { ...passed, testID, accessible: false, onPress: () => onPress?.({ nativeEvent: { action: "press" } }) },
      children,
    );
  }
  interface MockMarkerProps {
    children?: import("react").ReactNode;
    accessibilityLabel?: string;
    tracksViewChanges?: boolean;
    onPress?: (event: { stopPropagation: () => void }) => void;
  }
  function Marker({ children, accessibilityLabel, tracksViewChanges, onPress }: MockMarkerProps) {
    // On the stand-in's props for tests to read (whether Android is still redrawing the pin).
    const passed: Record<string, unknown> = { tracksViewChanges };
    return React.createElement(
      Pressable,
      { ...passed, accessibilityRole: "button", accessibilityLabel, onPress: () => onPress?.({ stopPropagation: () => undefined }) },
      children,
    );
  }
  return { __esModule: true, default: MapView, Marker, mockAnimateToRegion, mockMoveMap };
});
