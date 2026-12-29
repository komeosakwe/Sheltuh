import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import { MAX_WEBHOOK_BODY_BYTES } from "@/lib/server/handlers/orders/webhook";
import { stripeWebhook } from "@/lib/server/handlers/orders";
import { readText } from "@/lib/server/http";
import { SITE_URL, TestApi, WEBHOOK_SECRET } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

// The Stripe webhook reads its body with a cap (MAX_WEBHOOK_BODY_BYTES) before the signature is checked:
// 413 above it, whatever Content-Length says; the body under it is verified exactly as sent.

const signer = new Stripe("sk_test_not_a_real_key");

let api: TestApi;
let reset: () => Promise<void>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A signed event whose payload is exactly `size` bytes (UTF-8), padded in a metadata field. */
function payloadOf(size: number, filler = "a"): string {
  const base = { id: "evt_size", object: "event", type: "customer.created", data: { object: { id: "cus_1", note: "" } } };
  const empty = Buffer.byteLength(JSON.stringify(base));
  const fillerBytes = Buffer.byteLength(filler);
  const count = Math.floor((size - empty) / fillerBytes);
  base.data.object.note = filler.repeat(count) + "b".repeat(size - empty - count * fillerBytes);
  const payload = JSON.stringify(base);
  expect(Buffer.byteLength(payload)).toBe(size);
  return payload;
}

function signed(payload: string | ReadableStream<Uint8Array>, signedPayload: string, headers: Record<string, string> = {}) {
  const signature = signer.webhooks.generateTestHeaderString({ payload: signedPayload, secret: WEBHOOK_SECRET });
  return new Request(`${SITE_URL}/api/stripe/webhook`, {
    method: "POST",
    headers: { "stripe-signature": signature, "content-type": "application/json", ...headers },
    body: payload,
    // A stream body needs half-duplex (Node's fetch).
    ...(typeof payload === "string" ? {} : { duplex: "half" }),
  } as RequestInit);
}

/** The payload as a stream with no Content-Length, in 64 KB chunks. */
function streamOf(payload: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(payload);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + 64 * 1024));
      offset += 64 * 1024;
    },
  });
}

describe("the Stripe webhook's body limit", () => {
  it("is 1 MB", () => {
    expect(MAX_WEBHOOK_BODY_BYTES).toBe(1024 * 1024);
  });

  it("accepts a signed body of exactly the limit, verified as sent (multi-byte characters included)", async () => {
    const payload = payloadOf(MAX_WEBHOOK_BODY_BYTES, "ü");
    const verify = vi.spyOn(api.stripe.webhooks, "constructEvent");
    const res = await api.send(stripeWebhook, signed(payload, payload));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ received: true });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0][0]).toBe(payload);
  });

  it("refuses a body one byte over the limit with a 413, before the signature is checked", async () => {
    const payload = payloadOf(MAX_WEBHOOK_BODY_BYTES + 1);
    const verify = vi.spyOn(api.stripe.webhooks, "constructEvent");
    const res = await api.send(stripeWebhook, signed(payload, payload));
    expect(res.status).toBe(413);
    expect(res.body).toStrictEqual({ error: "That request is too large." });
    expect(verify).not.toHaveBeenCalled();
  });

  it("refuses an oversized body sent without Content-Length (streamed), as soon as it passes the limit", async () => {
    const payload = payloadOf(MAX_WEBHOOK_BODY_BYTES * 3);
    const verify = vi.spyOn(api.stripe.webhooks, "constructEvent");
    const req = signed(streamOf(payload), payload);
    expect(req.headers.get("content-length")).toBeNull();
    const res = await api.send(stripeWebhook, req);
    expect(res.status).toBe(413);
    expect(verify).not.toHaveBeenCalled();
  });

  it("refuses at once when Content-Length declares more than the limit", async () => {
    const payload = payloadOf(1000);
    const req = signed(payload, payload, { "content-length": String(MAX_WEBHOOK_BODY_BYTES + 1) });
    const res = await api.send(stripeWebhook, req);
    expect(res.status).toBe(413);
  });

  it("still refuses a body under the limit whose signature doesn't match", async () => {
    const payload = payloadOf(2000);
    const res = await api.send(stripeWebhook, signed(payload, payloadOf(2000, "c")));
    expect(res.status).toBe(400);
    expect(res.body).toStrictEqual({ error: "Invalid webhook signature." });
  });
});

describe("readText", () => {
  it("returns the body exactly as Request.text() does", async () => {
    const body = "\uFEFF{\"name\":\"Sheltüh 🎟\"}";
    const capped = await readText(new Request(SITE_URL, { method: "POST", body }), 1000);
    expect(capped).toBe(await new Request(SITE_URL, { method: "POST", body }).text());
  });

  it("an empty or missing body is the empty string", async () => {
    expect(await readText(new Request(SITE_URL, { method: "POST" }), 10)).toBe("");
    expect(await readText(new Request(SITE_URL, { method: "POST", body: "" }), 10)).toBe("");
  });
});
