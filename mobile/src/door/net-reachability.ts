import NetInfo from "@react-native-community/netinfo";

/**
 * Where NetInfo checks the internet is reachable. On iOS it pings a URL itself (Google's generate_204 by
 * default), which would tell Google each time the door goes on or off line; it pings Sheltüh instead. There's no
 * health route on the API, so it's a HEAD of the site's own origin: any 200 or 204 means reachable. (Android
 * asks the OS, so nothing is sent there.)
 */
export function reachabilityConfig(origin: string) {
  return {
    reachabilityUrl: `${origin}/`,
    reachabilityMethod: "HEAD" as const,
    reachabilityTest: async (response: Response) => response.status === 200 || response.status === 204,
  };
}

let configuredFor: string | null = null;

/** Once per origin: NetInfo.configure resets its state, so it isn't called again needlessly. */
export function configureReachability(origin: string): void {
  if (configuredFor === origin) return;
  configuredFor = origin;
  NetInfo.configure(reachabilityConfig(origin));
}
