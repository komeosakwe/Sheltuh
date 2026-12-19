import { act, renderHook, waitFor } from "@testing-library/react-native";
import { addRecent, createRecentSearches, MAX_RECENT, matchingRecent, parseRecent, type TextStore } from "~/fan/recent-searches";
import { deviceRecentSearches } from "~/fan/recent-searches-file";
import { useRecentSearches } from "~/fan/useRecentSearches";

// The app's cache folder, as a map of file name to text.
const mockFiles = new Map<string, string>();
jest.mock("expo-file-system", () => {
  class MockFile {
    readonly name: string;
    constructor(directory: { uri: string }, name: string) {
      this.name = `${directory.uri}/${name}`;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    async text() {
      return mockFiles.get(this.name) ?? "";
    }
    async write(text: string) {
      mockFiles.set(this.name, text);
    }
    delete() {
      mockFiles.delete(this.name);
    }
  }
  return { File: MockFile, Paths: { cache: { uri: "cache" }, document: { uri: "document" } } };
});

function memoryStore(initial: string | null = null): TextStore & { text: string | null } {
  const store = {
    text: initial,
    read: async () => store.text,
    write: async (text: string) => {
      store.text = text;
    },
    remove: async () => {
      store.text = null;
    },
  };
  return store;
}

describe("recent searches", () => {
  it("puts the newest first, keeps one of each ignoring case, and at most 5", () => {
    expect(addRecent([], "  zine fair ")).toEqual(["zine fair"]);
    expect(addRecent(["Zine fair", "jazz"], "zine FAIR")).toEqual(["zine FAIR", "jazz"]);
    expect(addRecent(["a1", "a2", "a3", "a4", "a5"], "a6")).toEqual(["a6", "a1", "a2", "a3", "a4"]);
    expect(MAX_RECENT).toBe(5);
    expect(addRecent(["jazz"], "   ")).toEqual(["jazz"]);
    expect(addRecent([], "x".repeat(150))).toEqual(["x".repeat(100)]);
  });

  it("reads a corrupt or foreign file as none, and a good one as saved (tidied)", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{not json")).toEqual([]);
    expect(parseRecent(JSON.stringify({ recent: ["jazz"] }))).toEqual([]);
    expect(parseRecent(JSON.stringify(["jazz", 4, "Jazz", "zine", "", "a", "b", "c", "d"]))).toEqual(["jazz", "zine", "a", "b", "c"]);
  });

  it("matches the words typed, ignoring case", () => {
    expect(matchingRecent(["Zine fair", "Northcote tonight", "jazz"], "ZIN")).toEqual(["Zine fair"]);
    expect(matchingRecent(["jazz"], " ")).toEqual(["jazz"]);
  });

  it("saves each add, reads the saved list once, and clears it", async () => {
    const store = memoryStore(JSON.stringify(["jazz"]));
    const recent = createRecentSearches(store);
    expect(await recent.list()).toEqual(["jazz"]);
    expect(await recent.add("Zine")).toEqual(["Zine", "jazz"]);
    expect(store.text).toBe(JSON.stringify(["Zine", "jazz"]));
    await recent.clear();
    expect(await recent.list()).toEqual([]);
    expect(store.text).toBeNull();
  });

  it("removes one search (App v8's Remove), saving what's left", async () => {
    const store = memoryStore(JSON.stringify(["jazz", "zine", "gig"]));
    const recent = createRecentSearches(store);
    expect(await recent.remove("zine")).toEqual(["jazz", "gig"]);
    expect(store.text).toBe(JSON.stringify(["jazz", "gig"]));
    expect(await recent.list()).toEqual(["jazz", "gig"]);
    // One that isn't there changes nothing.
    expect(await recent.remove("nope")).toEqual(["jazz", "gig"]);
  });

  it("takes a removed search off a screen's list at once", async () => {
    const store = memoryStore(JSON.stringify(["jazz", "zine"]));
    const recent = createRecentSearches(store);
    const { result } = await renderHook(() => useRecentSearches(recent));
    await waitFor(() => expect(result.current.recent).toEqual(["jazz", "zine"]));
    await act(async () => result.current.remove("jazz"));
    expect(result.current.recent).toEqual(["zine"]);
    expect(store.text).toBe(JSON.stringify(["zine"]));
  });

  it("keeps this run's list when the file can't be written, and empties it when it can't be removed", async () => {
    const store = memoryStore();
    store.write = async () => {
      throw new Error("disk full");
    };
    const recent = createRecentSearches(store);
    expect(await recent.add("jazz")).toEqual(["jazz"]);
    expect(await recent.list()).toEqual(["jazz"]);

    const stuck = memoryStore(JSON.stringify(["jazz"]));
    stuck.remove = async () => {
      throw new Error("locked");
    };
    await createRecentSearches(stuck).clear();
    expect(stuck.text).toBe("[]");
  });

  it("says so when the saved list can neither be removed nor emptied", async () => {
    const store = memoryStore(JSON.stringify(["jazz"]));
    store.remove = async () => {
      throw new Error("locked");
    };
    store.write = async () => {
      throw new Error("locked");
    };
    await expect(createRecentSearches(store).clear()).rejects.toThrow("locked");
  });

  it("keeps them in one file in the app's cache folder, and never sends them anywhere", async () => {
    const fetchSpy = jest.fn();
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      const recent = deviceRecentSearches();
      expect(await recent.list()).toEqual([]);
      await recent.add("zine fair");
      expect([...mockFiles.entries()]).toEqual([["cache/recent-searches.json", JSON.stringify(["zine fair"])]]);
      await recent.clear();
      expect(mockFiles.size).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("empties an open screen's list when it's cleared elsewhere (a sign-out on purpose)", async () => {
    const recent = createRecentSearches(memoryStore(JSON.stringify(["jazz", "zine"])));
    const { result } = await renderHook(() => useRecentSearches(recent));
    await waitFor(() => expect(result.current.recent).toEqual(["jazz", "zine"]));
    await act(async () => recent.clear());
    expect(result.current.recent).toEqual([]);
    expect(await recent.list()).toEqual([]);
  });

  it("keeps the list (and Clear) when clearing fails, and says so until a later clear or search works", async () => {
    const store = memoryStore(JSON.stringify(["jazz", "zine"]));
    const realRemove = store.remove;
    const realWrite = store.write;
    const lock = () => {
      store.remove = async () => {
        throw new Error("locked");
      };
      store.write = async () => {
        throw new Error("locked");
      };
    };
    const unlock = () => {
      store.remove = realRemove;
      store.write = realWrite;
    };
    const recent = createRecentSearches(store);
    const { result } = await renderHook(() => useRecentSearches(recent));
    await waitFor(() => expect(result.current.recent).toEqual(["jazz", "zine"]));

    lock();
    let cleared: boolean | undefined;
    await act(async () => {
      cleared = await result.current.clear();
    });
    expect(cleared).toBe(false);
    await waitFor(() => expect(result.current.clearFailed).toBe(true));
    expect(result.current.recent).toEqual(["jazz", "zine"]);
    expect(await recent.list()).toEqual(["jazz", "zine"]);

    // A search saved afterwards: the list is written again, so the message goes.
    unlock();
    await act(async () => result.current.add("art"));
    await waitFor(() => expect(result.current.clearFailed).toBe(false));
    expect(result.current.recent).toEqual(["art", "jazz", "zine"]);

    // Failed again, then a clear that works.
    lock();
    await act(async () => result.current.clear());
    await waitFor(() => expect(result.current.clearFailed).toBe(true));
    unlock();
    await act(async () => {
      cleared = await result.current.clear();
    });
    expect(cleared).toBe(true);
    await waitFor(() => expect(result.current.clearFailed).toBe(false));
    expect(result.current.recent).toEqual([]);
    expect(store.text).toBeNull();
  });
});
