import { createApiClient, type ApiClient } from "~/api/client";
import { appUserAgent } from "~/api/user-agent";
import { ViewBeacons } from "~/fan/beacons";
import { eventId } from "./fan-fixtures";

interface Sent {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
}

/** The app's real client over a fetch that answers `respond` (a 204 by default), recording what was sent. */
function client(respond: () => Promise<Response> = async () => new Response(null, { status: 204 })) {
  const sent: Sent[] = [];
  const fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    sent.push({ url, method: init.method, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return respond();
  });
  const api = createApiClient({
    origin: "https://sheltuh.example",
    getToken: async () => {
      throw new Error("a beacon never asks for a token");
    },
    fetch: fetch as unknown as typeof globalThis.fetch,
    userAgent: appUserAgent("0.1.0", "android"),
  });
  return { api, sent };
}

/** Lets the fire-and-forget request run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("the view beacon", () => {
  it("counts each event once per run of the app", async () => {
    const { api, sent } = client();
    const beacons = new ViewBeacons();
    beacons.record(api, eventId(1), null);
    beacons.record(api, eventId(1), "abc234");
    beacons.record(api, eventId(2), null);
    await settle();
    expect(sent.map((request) => request.url)).toEqual([
      `https://sheltuh.example/api/events/${eventId(1)}/view`,
      `https://sheltuh.example/api/events/${eventId(2)}/view`,
    ]);
  });

  it("is a direct view, with a tracking link's code when there is one (the server decides)", async () => {
    const { api, sent } = client();
    const beacons = new ViewBeacons();
    beacons.record(api, eventId(1), "abc234");
    beacons.record(api, eventId(2), null);
    await settle();
    expect(sent.map((request) => request.body)).toEqual([{ source: "direct", code: "abc234" }, { source: "direct" }]);
  });

  it("is a JSON POST naming the app (never okhttp), with no token", async () => {
    const { api, sent } = client();
    new ViewBeacons().record(api, eventId(1), null);
    await settle();
    expect(sent[0]?.method).toBe("POST");
    expect(sent[0]?.headers).toMatchObject({ "content-type": "application/json", "user-agent": "Sheltuh-app/0.1.0 (android)" });
    expect(sent[0]?.headers["user-agent"]).not.toMatch(/okhttp/i);
    expect(sent[0]?.headers).not.toHaveProperty("authorization");
  });

  it("never surfaces a failure, and doesn't try again", async () => {
    const { api, sent } = client(async () => {
      throw new TypeError("Network request failed");
    });
    const beacons = new ViewBeacons();
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    expect(() => beacons.record(api, eventId(1), null)).not.toThrow();
    beacons.record(api, eventId(1), null);
    await settle();
    await settle();
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });

  it("sends nothing for an id that isn't one", async () => {
    const request = jest.fn(async () => undefined);
    const api: ApiClient = { origin: "https://sheltuh.example", assetUrl: () => undefined, request: request as ApiClient["request"] };
    new ViewBeacons().record(api, "../admin", null);
    await settle();
    expect(request).not.toHaveBeenCalled();
  });
});
