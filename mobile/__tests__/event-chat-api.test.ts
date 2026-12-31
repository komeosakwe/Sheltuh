import { ApiError, createApiClient } from "~/api/client";
import {
  deleteEventChatMessage,
  getEventChat,
  getEventChatMessages,
  isEventChatUnavailable,
  joinEventChat,
  leaveEventChat,
  reportEventChatMessage,
  sendEventChatMessage,
} from "~/api/event-chat";
import { NotFoundError } from "~/api/events";
import { blockMember } from "~/api/people";

const ORIGIN = "https://sheltuh.example";
const EVENT = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
const MESSAGE = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function client(answer: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = jest.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url, init);
  });
  const api = createApiClient({ origin: ORIGIN, getToken: async () => "app-token", fetch: fetch as unknown as typeof globalThis.fetch });
  return { api, calls };
}

describe("the event chat API", () => {
  it("reads the state, joins accepting the rules, and leaves", async () => {
    const { api, calls } = client(async (_url, init) => (init.method === "DELETE" ? new Response(null, { status: 204 }) : json(200, { eventId: EVENT })));
    await getEventChat(api, EVENT);
    await joinEventChat(api, EVENT);
    await leaveEventChat(api, EVENT);
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ["GET", `${ORIGIN}/api/events/${EVENT}/chat`],
      ["PUT", `${ORIGIN}/api/events/${EVENT}/chat/me`],
      ["DELETE", `${ORIGIN}/api/events/${EVENT}/chat/me`],
    ]);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ acceptRules: true });
  });

  it("polls with after and since, and sends with the clientId", async () => {
    const { api, calls } = client(async () => json(200, { items: [], hasMore: false, removedSince: [], serverTime: "t" }));
    await getEventChatMessages(api, EVENT, { after: 12, since: "2026-12-31T01:02:03.000Z" });
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/events/${EVENT}/chat/messages?after=12&since=2026-12-31T01%3A02%3A03.000Z`);
    await sendEventChatMessage(api, EVENT, { body: "Hi", clientId: MESSAGE });
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ body: "Hi", clientId: MESSAGE });
  });

  it("an id that isn't a uuid is NotFoundError without a request; the API's 404 is NotFoundError too", async () => {
    const { api, calls } = client(async () => json(404, { error: "We couldn't find that event." }));
    await expect(getEventChat(api, "nope")).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteEventChatMessage(api, EVENT, "nope")).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toHaveLength(0);
    await expect(getEventChatMessages(api, EVENT)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("knows when the server has no chat for now", async () => {
    for (const code of ["event_chat_off", "event_chat_unavailable"]) {
      const { api } = client(async () => json(503, { error: "Unavailable.", code }));
      const error = await getEventChat(api, EVENT).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(isEventChatUnavailable(error)).toBe(true);
    }
    const { api } = client(async () => json(409, { error: "Off.", code: "chat_off" }));
    expect(isEventChatUnavailable(await joinEventChat(api, EVENT).catch((e: unknown) => e))).toBe(false);
  });

  it("reports a message and blocks its sender by chatMemberId", async () => {
    const { api, calls } = client(async () => json(201, { reportId: "r", createdAt: "t" }));
    await reportEventChatMessage(api, { chatMessageId: MESSAGE, reason: "spam" });
    await blockMember(api, { chatMemberId: MESSAGE });
    expect(calls.map((c) => [c.url, JSON.parse(String(c.init.body))])).toEqual([
      [`${ORIGIN}/api/reports`, { chatMessageId: MESSAGE, reason: "spam" }],
      [`${ORIGIN}/api/blocks`, { chatMemberId: MESSAGE }],
    ]);
  });
});
