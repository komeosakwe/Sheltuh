import { act, render } from "@testing-library/react-native";
import { Text } from "react-native";
import { appEnv, parseApiOrigin } from "~/config/env";
import { useOnline } from "~/door/useOnline";

type NetState = { isConnected: boolean | null; isInternetReachable: boolean | null };

// NetInfo, recording what's called in which order.
const mockCalls: string[] = [];
let mockListeners: ((state: NetState) => void)[] = [];
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: {
    configure: (config: { reachabilityUrl: string }) => mockCalls.push(`configure ${config.reachabilityUrl}`),
    addEventListener: (listener: (state: NetState) => void) => {
      mockCalls.push("subscribe");
      mockListeners.push(listener);
      return () => {
        mockListeners = mockListeners.filter((l) => l !== listener);
      };
    },
  },
}));

function Probe({ onBackOnline }: { onBackOnline?: () => void }) {
  const online = useOnline(onBackOnline);
  return <Text>{online ? "online" : "offline"}</Text>;
}

const emit = (state: NetState) =>
  act(async () => {
    for (const listener of mockListeners) listener(state);
  });

beforeEach(() => {
  mockCalls.length = 0;
  mockListeners = [];
});

describe("NetInfo's reachability check", () => {
  it("is pointed at Sheltüh before anything subscribes, and only once (net-reachability.ts:23)", async () => {
    await render(
      <>
        <Probe />
        <Probe />
      </>,
    );
    // The build's own API origin (sheltuh.example in Jest, or whatever the CI env sets).
    expect(mockCalls).toEqual([`configure ${parseApiOrigin(appEnv.apiOrigin)}/`, "subscribe", "subscribe"]);
  });

  it("without an API origin nothing subscribes, so NetInfo never runs its default (Google) check (useOnline.ts:12)", async () => {
    const origin = appEnv.apiOrigin;
    appEnv.apiOrigin = undefined;
    try {
      const view = await render(<Probe />);
      expect(mockCalls).toEqual([]);
      expect(view.getByText("online")).toBeTruthy();
    } finally {
      appEnv.apiOrigin = origin;
    }
  });
});

describe("back online", () => {
  it("unknown after offline shows online, but back online waits for Sheltüh's check to say reachable (useOnline.ts:24)", async () => {
    const onBackOnline = jest.fn();
    const view = await render(<Probe onBackOnline={onBackOnline} />);
    await emit({ isConnected: false, isInternetReachable: false });
    expect(view.getByText("offline")).toBeTruthy();
    // Connected again, the HEAD of Sheltüh still out.
    await emit({ isConnected: true, isInternetReachable: null });
    expect(view.getByText("online")).toBeTruthy();
    expect(onBackOnline).not.toHaveBeenCalled();
    await emit({ isConnected: true, isInternetReachable: true });
    expect(onBackOnline).toHaveBeenCalledTimes(1);
    // Still online: once per offline spell.
    await emit({ isConnected: true, isInternetReachable: true });
    expect(onBackOnline).toHaveBeenCalledTimes(1);
  });

  it("a check that fails after unknown isn't back online; the next spell's recovery still is", async () => {
    const onBackOnline = jest.fn();
    await render(<Probe onBackOnline={onBackOnline} />);
    await emit({ isConnected: false, isInternetReachable: false });
    await emit({ isConnected: true, isInternetReachable: null });
    await emit({ isConnected: true, isInternetReachable: false });
    expect(onBackOnline).not.toHaveBeenCalled();
    await emit({ isConnected: true, isInternetReachable: true });
    expect(onBackOnline).toHaveBeenCalledTimes(1);
  });

  it("never fires without an offline spell first, unknown or reachable", async () => {
    const onBackOnline = jest.fn();
    await render(<Probe onBackOnline={onBackOnline} />);
    await emit({ isConnected: true, isInternetReachable: null });
    await emit({ isConnected: true, isInternetReachable: true });
    expect(onBackOnline).not.toHaveBeenCalled();
  });
});
