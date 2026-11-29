import { render } from "@testing-library/react-native";
import { Text } from "react-native";
import { useOnline } from "~/door/useOnline";

// NetInfo, recording what's called in which order.
const mockCalls: string[] = [];
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: {
    configure: (config: { reachabilityUrl: string }) => mockCalls.push(`configure ${config.reachabilityUrl}`),
    addEventListener: () => {
      mockCalls.push("subscribe");
      return () => undefined;
    },
  },
}));

function Probe() {
  const online = useOnline();
  return <Text>{online ? "online" : "offline"}</Text>;
}

describe("NetInfo's reachability check", () => {
  it("is pointed at Sheltüh before anything subscribes, and only once (net-reachability.ts:23)", async () => {
    await render(
      <>
        <Probe />
        <Probe />
      </>,
    );
    expect(mockCalls).toEqual(["configure https://sheltuh.example/", "subscribe", "subscribe"]);
  });
});
