import { createObjectStorage, type ObjectStorage } from "@/lib/server/object-storage";

/** A made-up account, bucket and key: the fake answers whatever is signed with them. */
export const FAKE_R2_ENV = {
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_BUCKET: "sheltuh-album-test",
  R2_ACCESS_KEY_ID: "test-access-key-id",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key",
} as const;

export const FAKE_R2_ORIGIN = `https://${FAKE_R2_ENV.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const BUCKET_PATH = `/${FAKE_R2_ENV.R2_BUCKET}/`;

export interface FakeR2Object {
  bytes: Uint8Array;
  contentType: string;
  cacheControl?: string;
}

/**
 * An in-memory R2 bucket behind the real client (lib/server/object-storage.ts,
 * signing included), answering its HEAD, GET, PUT and DeleteObjects calls.
 * No network. Tests put what a phone would upload with `upload()`.
 */
export class FakeR2 {
  readonly objects = new Map<string, FakeR2Object>();
  /** Every call the client made: the operation and the key(s). */
  readonly calls: { op: "head" | "get" | "put" | "remove"; keys: string[] }[] = [];
  /** Operations answered with a 500 (R2 down). */
  readonly failing = new Set<"head" | "get" | "put" | "remove">();
  /** Keys DeleteObjects reports as not deleted. */
  readonly undeletable = new Set<string>();
  /** Keys whose PUT is answered with a 500 (one file of several failing). */
  readonly failingPuts = new Set<string>();
  /** When set, DeleteObjects answers 200 with this body and deletes nothing (a proxy's or error page's body). */
  deleteAnswer: string | undefined;
  readonly storage: ObjectStorage;

  constructor(now: () => Date = () => new Date()) {
    const storage = createObjectStorage({ ...FAKE_R2_ENV }, (input, init) => this.handle(String(input), init), now);
    if (!storage) throw new Error("FakeR2: the test env didn't make a storage");
    this.storage = storage;
  }

  /** The phone's or browser's PUT to a presigned upload URL. */
  upload(key: string, bytes: Uint8Array, contentType = "image/jpeg"): void {
    this.objects.set(key, { bytes: bytes.slice(), contentType });
  }

  count(op: FakeR2["calls"][number]["op"]): number {
    return this.calls.filter((c) => c.op === op).length;
  }

  keys(prefix = ""): string[] {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  private async handle(url: string, init: RequestInit | undefined): Promise<Response> {
    const { origin, pathname, searchParams } = new URL(url);
    const headers = new Headers(init?.headers);
    if (origin !== FAKE_R2_ORIGIN) throw new Error(`FakeR2: unexpected origin ${origin}`);
    if (!headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256 Credential=test-access-key-id/")) {
      return new Response("unsigned", { status: 403 });
    }
    if (init?.redirect !== "error") throw new Error("FakeR2: the client must refuse redirects");
    const method = init?.method ?? "GET";
    const body = init?.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : undefined;

    if (method === "POST" && searchParams.has("delete") && pathname === BUCKET_PATH.slice(0, -1)) {
      const xml = new TextDecoder().decode(body);
      const keys = [...xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
      this.calls.push({ op: "remove", keys });
      if (this.failing.has("remove")) return new Response("down", { status: 500 });
      if (this.deleteAnswer !== undefined) return new Response(this.deleteAnswer, { status: 200 });
      const errors = keys.filter((k) => this.undeletable.has(k));
      for (const key of keys) if (!this.undeletable.has(key)) this.objects.delete(key);
      const out = `<?xml version="1.0"?><DeleteResult>${errors
        .map((k) => `<Error><Key>${k}</Key><Code>InternalError</Code></Error>`)
        .join("")}</DeleteResult>`;
      return new Response(out, { status: 200, headers: { "content-type": "application/xml" } });
    }

    if (!pathname.startsWith(BUCKET_PATH)) throw new Error(`FakeR2: unexpected path ${pathname}`);
    const key = decodeURIComponent(pathname.slice(BUCKET_PATH.length));
    const op = method === "HEAD" ? "head" : method === "GET" ? "get" : method === "PUT" ? "put" : undefined;
    if (!op) throw new Error(`FakeR2: unexpected method ${method}`);
    this.calls.push({ op, keys: [key] });
    if (this.failing.has(op)) return new Response("down", { status: 500 });

    if (op === "put") {
      if (this.failingPuts.has(key)) return new Response("down", { status: 500 });
      this.objects.set(key, {
        bytes: body ?? new Uint8Array(0),
        contentType: headers.get("content-type") ?? "",
        cacheControl: headers.get("cache-control") ?? undefined,
      });
      return new Response(null, { status: 200 });
    }
    const object = this.objects.get(key);
    if (!object) return new Response(op === "head" ? null : "NoSuchKey", { status: 404 });
    const meta = { "content-length": String(object.bytes.length), "content-type": object.contentType };
    if (op === "head") return new Response(null, { status: 200, headers: meta });
    return new Response(new Uint8Array(object.bytes), { status: 200, headers: meta });
  }
}
