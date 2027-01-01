import { createHash } from "node:crypto";
import { R2_ACCOUNT_ID_PATTERN as ACCOUNT_ID, R2_BUCKET_PATTERN as BUCKET } from "@/lib/album-storage-source";
import { EMPTY_SHA256, presignUrl, sha256Hex, signRequest, type SigV4Credentials } from "./sigv4";

/**
 * The event album's file storage (docs/architecture.md, "Event album"):
 * Cloudflare R2, through its S3-compatible API, signed with SigV4
 * (./sigv4.ts; no SDK). One private bucket; nothing in it is public.
 *
 * The only module that reads R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and
 * R2_SECRET_ACCESS_KEY (server-only). The key should be an R2 API token
 * limited to Object Read & Write on this one bucket (docs/supabase-setup.md,
 * "Event album"). The secret is used to sign here and is never sent, logged
 * or put in an error message; nor is a signed URL or an object key. Without
 * all four (or with an account id or bucket name that can't be one),
 * createObjectStorage returns undefined: the album routes that need storage
 * answer 503 and nothing else is affected.
 *
 * Paths are path-style (https://{account}.r2.cloudflarestorage.com/{bucket}/{key}),
 * which R2's S3 API always accepts. Redirects are refused (`redirect:
 * "error"`), so a signed request never follows one.
 *
 * Presigned URLs (uploads from the phone or browser, and reading photos) are
 * made here with no network call.
 */

/** Per request: metadata calls, and byte transfers (at most 8 MB in, a few MB out). */
const METADATA_TIMEOUT_MS = 10_000;
const TRANSFER_TIMEOUT_MS = 30_000;
/** S3's DeleteObjects takes up to 1,000 keys. */
const DELETE_BATCH = 1000;

/** Our keys only ever use these (staged/{event}/{user}/{upload}, p/{event}/{photo}/full.jpg). */
const KEY = /^[a-z0-9][a-z0-9./-]{0,300}$/;

/** A storage call failed (network, timeout, or an unexpected status). Its message never holds a key, a URL or the secret. */
export class ObjectStorageError extends Error {
  constructor(
    readonly operation: string,
    readonly status?: number,
  ) {
    super(`Album storage ${operation} failed${status === undefined ? "" : ` (HTTP ${status})`}.`);
    this.name = "ObjectStorageError";
  }
}

export interface PresignedUpload {
  url: string;
  /** Headers the PUT must carry exactly as given (signed). The body must be exactly the size asked for. */
  headers: Record<string, string>;
}

export interface ObjectStorage {
  /**
   * The storage's origin plus bucket path, for the Content Security Policy
   * (lib/csp.ts): e.g. https://{account}.r2.cloudflarestorage.com/{bucket}/.
   */
  readonly browserSource: string;
  /** A URL one PUT can write `key` with, for `expiresSeconds`, locked to this content type and exact size. */
  presignPut(key: string, contentType: string, sizeBytes: number, expiresSeconds: number, at?: Date): PresignedUpload;
  /**
   * A URL that reads `key`, signed at `signedAt` and working for `expiresSeconds` from then. With `download`, the
   * response is an attachment with that file name (and type).
   */
  presignGet(key: string, options: { signedAt: Date; expiresSeconds: number; download?: { filename: string; contentType: string } }): string;
  /** The object's size, or null if there's none. */
  head(key: string): Promise<{ size: number } | null>;
  /** The object's bytes; "missing" if there's none, "too_large" as soon as more than `maxBytes` arrive. */
  get(key: string, maxBytes: number): Promise<Uint8Array | "missing" | "too_large">;
  /** Writes (or overwrites) an object. */
  put(key: string, bytes: Uint8Array, contentType: string, cacheControl: string): Promise<void>;
  /** Deletes objects (ones that aren't there are fine). Resolves with the keys that couldn't be deleted. */
  remove(keys: string[]): Promise<string[]>;
}

/** Reads a response body, stopping (and cancelling it) once it passes `max` bytes. */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

const xmlEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlUnescape = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/**
 * The keys a DeleteObjects answer lists under <Error> (with Quiet, only failures are listed). An answer that isn't
 * a <DeleteResult> at all (an error page, a proxy's body, something cut short) says nothing was deleted: null, so
 * the caller treats the whole batch as failed rather than as done.
 */
export function failedDeleteKeys(xml: string): string[] | null {
  if (!/<DeleteResult[\s>/]/.test(xml)) return null;
  const failed: string[] = [];
  for (const match of xml.matchAll(/<Error>([\s\S]*?)<\/Error>/g)) {
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(match[1]);
    if (key) failed.push(xmlUnescape(key[1]));
  }
  return failed;
}

export function assertKey(key: string): void {
  if (!KEY.test(key) || key.includes("..") || key.includes("//")) throw new ObjectStorageError("key");
}

/**
 * The album's storage, or undefined when R2_ACCOUNT_ID, R2_BUCKET,
 * R2_ACCESS_KEY_ID or R2_SECRET_ACCESS_KEY is unset (or the first two can't
 * be an account id and a bucket name). `fetchImpl` and `now` are for tests.
 */
export function createObjectStorage(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): ObjectStorage | undefined {
  const account = env.R2_ACCOUNT_ID?.trim().toLowerCase();
  const bucket = env.R2_BUCKET?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  if (!account || !bucket || !accessKeyId || !secretAccessKey) return undefined;
  if (!ACCOUNT_ID.test(account) || !BUCKET.test(bucket)) return undefined;

  const origin = `https://${account}.r2.cloudflarestorage.com`;
  const credentials: SigV4Credentials = { accessKeyId, secretAccessKey, region: "auto", service: "s3" };
  const pathOf = (key: string) => {
    assertKey(key);
    return `/${bucket}/${key}`;
  };

  async function call(
    operation: string,
    method: string,
    path: string,
    options: { query?: [string, string][]; headers?: Record<string, string>; body?: Uint8Array; timeoutMs: number },
  ): Promise<Response> {
    const body = options.body;
    const signed = signRequest({
      method,
      origin,
      path,
      query: options.query,
      headers: options.headers,
      payloadHash: body ? sha256Hex(body) : EMPTY_SHA256,
      credentials,
      at: now(),
    });
    try {
      return await fetchImpl(signed.url, {
        method,
        headers: signed.headers,
        body: body ? new Blob([new Uint8Array(body)]) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch {
      // The cause (a network, redirect or timeout error) is dropped: it can quote the URL.
      throw new ObjectStorageError(operation);
    }
  }

  async function drain(res: Response): Promise<void> {
    await res.body?.cancel().catch(() => {});
  }

  return {
    browserSource: `${origin}/${bucket}/`,

    presignPut(key, contentType, sizeBytes, expiresSeconds, at = now()) {
      const headers = { "content-type": contentType, "content-length": String(sizeBytes) };
      const url = presignUrl({ method: "PUT", origin, path: pathOf(key), headers, credentials, at, expiresSeconds });
      // Content-Length is set by the browser or phone from the body; only the type is theirs to send.
      return { url, headers: { "content-type": contentType } };
    },

    presignGet(key, { signedAt, expiresSeconds, download }) {
      const query: [string, string][] = download
        ? [
            ["response-content-disposition", `attachment; filename="${download.filename}"`],
            ["response-content-type", download.contentType],
          ]
        : [];
      return presignUrl({ method: "GET", origin, path: pathOf(key), query, credentials, at: signedAt, expiresSeconds });
    },

    async head(key) {
      const res = await call("head", "HEAD", pathOf(key), { timeoutMs: METADATA_TIMEOUT_MS });
      await drain(res);
      if (res.status === 404) return null;
      if (!res.ok) throw new ObjectStorageError("head", res.status);
      const size = Number(res.headers.get("content-length"));
      if (!Number.isFinite(size) || size < 0) throw new ObjectStorageError("head", res.status);
      return { size };
    },

    async get(key, maxBytes) {
      const res = await call("get", "GET", pathOf(key), { timeoutMs: TRANSFER_TIMEOUT_MS });
      if (res.status === 404) {
        await drain(res);
        return "missing";
      }
      if (!res.ok) {
        await drain(res);
        throw new ObjectStorageError("get", res.status);
      }
      try {
        return (await readCapped(res, maxBytes)) ?? "too_large";
      } catch {
        throw new ObjectStorageError("get", res.status);
      }
    },

    async put(key, bytes, contentType, cacheControl) {
      const res = await call("put", "PUT", pathOf(key), {
        headers: { "content-type": contentType, "cache-control": cacheControl },
        body: bytes,
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      await drain(res);
      if (!res.ok) throw new ObjectStorageError("put", res.status);
    },

    async remove(keys) {
      const failed: string[] = [];
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const batch = keys.slice(i, i + DELETE_BATCH);
        for (const key of batch) assertKey(key);
        const xml =
          `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>` +
          batch.map((key) => `<Object><Key>${xmlEscape(key)}</Key></Object>`).join("") +
          `</Delete>`;
        const body = new TextEncoder().encode(xml);
        const res = await call("remove", "POST", `/${bucket}`, {
          query: [["delete", ""]],
          headers: {
            "content-type": "application/xml",
            "content-md5": createHash("md5").update(body).digest("base64"),
          },
          body,
          timeoutMs: METADATA_TIMEOUT_MS,
        });
        if (!res.ok) {
          await drain(res);
          throw new ObjectStorageError("remove", res.status);
        }
        const text = await res.text().catch(() => {
          throw new ObjectStorageError("remove", res.status);
        });
        const notDeleted = failedDeleteKeys(text);
        if (notDeleted === null) throw new ObjectStorageError("remove", res.status);
        failed.push(...notDeleted);
      }
      return failed;
    },
  };
}
