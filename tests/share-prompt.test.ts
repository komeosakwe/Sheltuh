// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Which orders this tab is checking out (lib/share-prompt.ts): asked to share once, and never for anyone else's visit. */

const ORDER = `ord_${"ab12".repeat(8)}`;
type Module = typeof import("@/lib/share-prompt");

/** A page load: a fresh copy of the module (its memory gone, storage kept). */
async function pageLoad(): Promise<Module> {
  vi.resetModules();
  return import("@/lib/share-prompt");
}

beforeEach(() => window.sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("the share prompt's note", () => {
  it("is taken once, across page loads: a reload doesn't ask again", async () => {
    (await pageLoad()).rememberSharePrompt({ url: `/checkout/pay?order=${ORDER}`, orderId: ORDER });
    // Stripe sends the tab back: another page load.
    expect((await pageLoad()).takeSharePrompt(ORDER)).toBe(true);
    const reloaded = await pageLoad();
    expect(reloaded.takeSharePrompt(ORDER)).toBe(false);
    // Checked out again under the same id: still once per order.
    reloaded.rememberSharePrompt({ orderId: ORDER });
    expect(reloaded.takeSharePrompt(ORDER)).toBe(false);
  });

  it("an order this tab didn't check out isn't asked about", async () => {
    const prompt = await pageLoad();
    expect(prompt.takeSharePrompt(ORDER)).toBe(false);
    prompt.rememberSharePrompt({ orderId: `ord_${"0".repeat(32)}` });
    expect(prompt.takeSharePrompt(ORDER)).toBe(false);
  });

  it("reads the order from the address when that's all there is (a guest's confirmed order), and ignores one without", async () => {
    const prompt = await pageLoad();
    prompt.rememberSharePrompt({ url: `https://sheltuh.test/checkout/success?session_id=${ORDER}` });
    expect(prompt.takeSharePrompt(ORDER)).toBe(true);
    prompt.rememberSharePrompt({ url: "https://sheltuh.test/events/neon-static" });
    prompt.rememberSharePrompt({});
    expect(JSON.parse(window.sessionStorage.getItem("sheltuh:share-prompt:v1") ?? "[]")).toHaveLength(1);
  });

  it("never keeps the order id (it opens the order's page)", async () => {
    (await pageLoad()).rememberSharePrompt({ orderId: ORDER });
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(ORDER.slice(4));
  });

  it("without storage: asked once in this page load, never on a reload, and nothing throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const prompt = await pageLoad();
    prompt.rememberSharePrompt({ orderId: ORDER });
    expect(prompt.takeSharePrompt(ORDER)).toBe(true);
    expect(prompt.takeSharePrompt(ORDER)).toBe(false);
    expect((await pageLoad()).takeSharePrompt(ORDER)).toBe(false);
  });

  it("unreadable storage is started again", async () => {
    window.sessionStorage.setItem("sheltuh:share-prompt:v1", '{"not":"a list"');
    const prompt = await pageLoad();
    prompt.rememberSharePrompt({ orderId: ORDER });
    expect((await pageLoad()).takeSharePrompt(ORDER)).toBe(true);
  });
});
