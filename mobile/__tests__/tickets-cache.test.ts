import { webcrypto } from "node:crypto";
import { createEncryptedStorage, type BlobStore, type Cipher, type KeyStore } from "~/auth/encrypted-storage";
import type { MyTicketItem } from "~/shared";
import { createTicketsCache, KEEP_AFTER_END_MS, TICKETS_CACHE_NAME } from "~/fan/tickets/tickets-cache";
import type { OrderTicketView } from "~/fan/tickets/ticket-view";

const plain = (bytes: Uint8Array) => new Uint8Array(bytes);
const subtle = webcrypto.subtle;
const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const fromB64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));
const importKey = (key: string) => subtle.importKey("raw", fromB64(key), "AES-GCM", false, ["encrypt", "decrypt"]);

/** Real AES-256-GCM (Node's WebCrypto), as the session storage's tests use. */
const nodeCipher: Cipher = {
  async generateKey() {
    return toB64(webcrypto.getRandomValues(new Uint8Array(32)));
  },
  async seal(plaintext, key, additionalData) {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: plain(additionalData) }, await importKey(key), plain(plaintext)));
    return toB64(new Uint8Array([...iv, ...sealed]));
  },
  async open(sealed, key, additionalData) {
    const bytes = fromB64(sealed);
    return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: plain(additionalData) }, await importKey(key), bytes.slice(12)));
  },
};

function setup(start = Date.parse("2026-12-12T00:00:00Z")) {
  const data = new Map<string, string>();
  const blobs: BlobStore = {
    read: async (name) => data.get(name) ?? null,
    write: async (name, value) => void data.set(name, value),
    remove: async (name) => void data.delete(name),
    clear: async () => data.clear(),
  };
  const keyBox = { value: null as string | null };
  const keys: KeyStore = {
    get: async () => keyBox.value,
    set: async (key) => {
      keyBox.value = key;
    },
    remove: async () => {
      keyBox.value = null;
    },
  };
  const clock = { now: start };
  const cache = createTicketsCache(createEncryptedStorage({ blobs, keys, cipher: nodeCipher }), () => clock.now);
  return { cache, data, keyBox, clock };
}

const ITEM: MyTicketItem = {
  kind: "order",
  section: "upcoming",
  orderId: `ord_${"a".repeat(32)}`,
  status: "paid",
  totalCents: 4976,
  ticketCount: 2,
  heldCount: 2,
  pendingCount: 0,
  checkedInCount: 0,
  eventTitle: "Neon Static",
  eventListed: true,
};

function view(endsAt?: string): OrderTicketView {
  return {
    kind: "order",
    status: "paid",
    reference: "#7C1F2E0A",
    eventTitle: "Neon Static",
    eventListed: true,
    ...(endsAt ? { eventStartsAt: endsAt, eventEndsAt: endsAt } : {}),
    totalCents: 4976,
    tickets: [{ ticketCode: "7KQM-2HXD", ticketTypeName: "General", checkedInAt: null, ticketNumber: 1 }],
  };
}

describe("tickets cache", () => {
  it("keeps the list and opened tickets for the account, encrypted at rest under its own name", async () => {
    const { cache, data, clock } = setup();
    await cache.writeList("acct-1", { items: [ITEM], counts: { upcoming: 1, past: 0 } }, cache.epoch());
    await cache.writeView("acct-1", "order:x", view("2026-12-20T10:00:00Z"), cache.epoch());
    await expect(cache.readList("acct-1")).resolves.toEqual({ items: [ITEM], counts: { upcoming: 1, past: 0 }, savedAt: clock.now });
    await expect(cache.readView("acct-1", "order:x")).resolves.toMatchObject({ view: { reference: "#7C1F2E0A" }, savedAt: clock.now });
    // Sealed: neither the code nor the title is readable on disk.
    const stored = data.get(TICKETS_CACHE_NAME) ?? "";
    expect(stored.startsWith("v1.")).toBe(true);
    expect(stored).not.toContain("7KQM-2HXD");
    expect(stored).not.toContain("Neon Static");
  });

  it("never hands one account's tickets to another: they're wiped on the account change", async () => {
    const { cache, data, keyBox } = setup();
    await cache.writeList("acct-1", { items: [ITEM], counts: { upcoming: 1, past: 0 } }, cache.epoch());
    await expect(cache.readList("acct-2")).resolves.toBeNull();
    expect(data.size).toBe(0);
    expect(keyBox.value).toBeNull();
    await expect(cache.readList("acct-1")).resolves.toBeNull();
  });

  it("a write for another account replaces the first account's entries", async () => {
    const { cache } = setup();
    await cache.writeView("acct-1", "order:x", view(), cache.epoch());
    await cache.writeView("acct-2", "order:y", view(), cache.epoch());
    await expect(cache.readView("acct-2", "order:x")).resolves.toBeNull();
    await expect(cache.readView("acct-2", "order:y")).resolves.not.toBeNull();
  });

  it("an unknown account (null) is never handed anyone's tickets", async () => {
    const { cache } = setup();
    await cache.writeList("acct-1", { items: [ITEM], counts: { upcoming: 1, past: 0 } }, cache.epoch());
    await cache.writeView("acct-1", "order:x", view(), cache.epoch());
    await expect(cache.readList(null)).resolves.toBeNull();
    await expect(cache.readView(null, "order:x")).resolves.toBeNull();
    // And it isn't wiped by asking: the account's own read still has it.
    await expect(cache.readList("acct-1")).resolves.not.toBeNull();
  });

  it("drops tickets whose event ended more than 30 days ago, and dropped or refunded ones on request", async () => {
    const { cache, clock } = setup();
    await cache.writeView("acct-1", "order:old", view("2026-12-13T00:00:00Z"), cache.epoch());
    await cache.writeView("acct-1", "order:keep", view("2026-12-20T00:00:00Z"), cache.epoch());
    clock.now = Date.parse("2026-12-13T00:00:00Z") + KEEP_AFTER_END_MS + 1;
    await cache.writeView("acct-1", "order:new", view("2027-02-20T00:00:00Z"), cache.epoch());
    await expect(cache.readView("acct-1", "order:old")).resolves.toBeNull();
    await expect(cache.readView("acct-1", "order:keep")).resolves.not.toBeNull();
    await cache.dropView("acct-1", "order:keep", cache.epoch());
    await expect(cache.readView("acct-1", "order:keep")).resolves.toBeNull();
    await expect(cache.readView("acct-1", "order:new")).resolves.not.toBeNull();
  });

  it("wipe (sign-out) deletes the key and every value", async () => {
    const { cache, data, keyBox } = setup();
    await cache.writeList("acct-1", { items: [ITEM], counts: { upcoming: 1, past: 0 } }, cache.epoch());
    expect(keyBox.value).not.toBeNull();
    await cache.wipe();
    expect(keyBox.value).toBeNull();
    expect(data.size).toBe(0);
    await expect(cache.readList("acct-1")).resolves.toBeNull();
  });

  it("drops a write whose request began before a wipe (a slow answer after sign-out)", async () => {
    const { cache, data } = setup();
    const since = cache.epoch();
    await cache.wipe();
    await cache.writeList("acct-1", { items: [ITEM], counts: { upcoming: 1, past: 0 } }, since);
    await cache.writeView("acct-1", "order:x", view(), since);
    expect(data.size).toBe(0);
    await cache.writeView("acct-1", "order:x", view(), cache.epoch());
    await expect(cache.readView("acct-1", "order:x")).resolves.not.toBeNull();
  });

  it("a drop never re-creates the cache after a wipe, or for another account", async () => {
    const { cache, data, keyBox } = setup();
    await cache.writeView("acct-1", "order:x", view(), cache.epoch());
    const since = cache.epoch();
    await cache.wipe();
    await cache.dropView("acct-1", "order:x", since);
    expect(data.size).toBe(0);
    expect(keyBox.value).toBeNull();
    // Even with a current epoch, nothing stored means nothing written.
    await cache.dropView("acct-1", "order:x", cache.epoch());
    expect(data.size).toBe(0);
    expect(keyBox.value).toBeNull();
  });

  it("two writes at once both land (they run in turn)", async () => {
    const { cache } = setup();
    await Promise.all([cache.writeView("acct-1", "order:a", view(), cache.epoch()), cache.writeView("acct-1", "order:b", view(), cache.epoch())]);
    await expect(cache.readView("acct-1", "order:a")).resolves.not.toBeNull();
    await expect(cache.readView("acct-1", "order:b")).resolves.not.toBeNull();
  });
});
