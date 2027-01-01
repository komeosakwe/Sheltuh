import { createHash, createHmac } from "node:crypto";

/**
 * AWS Signature Version 4, as S3-compatible storage (Cloudflare R2) takes it:
 * header-signed requests (Authorization) and presigned URLs (the X-Amz-*
 * query). Written by hand, no dependency (plan D13), and checked against
 * AWS's published examples (tests/server/object-storage.test.ts).
 *
 * S3's rules, which differ from other AWS services': the path is
 * URI-encoded once (each segment; `/` kept) and never normalised, so an
 * object key is signed exactly as sent. Query names and values are
 * URI-encoded and sorted. Header values are trimmed with inner runs of
 * spaces folded to one.
 *
 * Never logs: a signature, a key or a URL can't leave this module except as
 * the caller's return value.
 */

export const SIGV4_ALGORITHM = "AWS4-HMAC-SHA256";
/** The SHA-256 of nothing: a GET's, HEAD's or DELETE's payload hash. */
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
/** A presigned URL's payload hash: the body isn't known when it's signed. */
export const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** R2's is "auto". */
  region: string;
  /** "s3". */
  service: string;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/** RFC 3986 percent-encoding of UTF-8 bytes, upper-case hex; unreserved characters kept, and `/` too unless `encodeSlash`. */
export function uriEncode(value: string, encodeSlash = true): string {
  let out = "";
  for (const byte of Buffer.from(value, "utf8")) {
    const char = String.fromCharCode(byte);
    if (byte < 0x80 && (UNRESERVED.test(char) || (!encodeSlash && char === "/"))) out += char;
    else out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

/** An S3 path as signed and as sent: each segment encoded once, slashes kept. `path` starts with "/". */
export function canonicalPath(path: string): string {
  return uriEncode(path, false);
}

/** `20130524T000000Z` */
export function amzDate(at: Date): string {
  return at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export interface CanonicalInput {
  method: string;
  /** The raw path, not yet encoded (canonicalPath encodes it). */
  path: string;
  /** Raw names and values; encoded and sorted here. */
  query: readonly (readonly [string, string])[];
  /** Every header to sign (names in any case). */
  headers: Readonly<Record<string, string>>;
  payloadHash: string;
}

/** The canonical query string: each name and value encoded, sorted by name then value. */
export function canonicalQuery(query: readonly (readonly [string, string])[]): string {
  return query
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

/** The canonical request, and the signed headers' list. */
export function canonicalRequest(input: CanonicalInput): { canonical: string; signedHeaders: string } {
  const headers = Object.entries(input.headers)
    .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/ +/g, " ")] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const signedHeaders = headers.map(([name]) => name).join(";");
  const canonical = [
    input.method.toUpperCase(),
    canonicalPath(input.path),
    canonicalQuery(input.query),
    headers.map(([name, value]) => `${name}:${value}\n`).join(""),
    signedHeaders,
    input.payloadHash,
  ].join("\n");
  return { canonical, signedHeaders };
}

/** `20130524/us-east-1/s3/aws4_request` */
export function credentialScope(at: Date, credentials: Pick<SigV4Credentials, "region" | "service">): string {
  return `${amzDate(at).slice(0, 8)}/${credentials.region}/${credentials.service}/aws4_request`;
}

export function stringToSign(at: Date, scope: string, canonical: string): string {
  return [SIGV4_ALGORITHM, amzDate(at), scope, sha256Hex(canonical)].join("\n");
}

/** The derived signing key for a day (`yyyymmdd`), region and service. */
export function signingKey(secretAccessKey: string, day: string, region: string, service: string): Buffer {
  const date = hmac(`AWS4${secretAccessKey}`, day);
  return hmac(hmac(hmac(date, region), service), "aws4_request");
}

/** The hex signature of `canonical`, signed at `at`. */
export function signCanonical(canonical: string, at: Date, credentials: SigV4Credentials): string {
  const scope = credentialScope(at, credentials);
  const key = signingKey(credentials.secretAccessKey, amzDate(at).slice(0, 8), credentials.region, credentials.service);
  return createHmac("sha256", key).update(stringToSign(at, scope, canonical), "utf8").digest("hex");
}

export interface SignedRequestInput {
  method: string;
  /** e.g. "https://abc.r2.cloudflarestorage.com" (no path). */
  origin: string;
  /** Raw path ("/bucket/key"). */
  path: string;
  query?: readonly (readonly [string, string])[];
  /** Extra headers to sign and send (content-type, range, …). Host, x-amz-date and x-amz-content-sha256 are added. */
  headers?: Readonly<Record<string, string>>;
  /** The body's SHA-256 (hex); EMPTY_SHA256 for none. */
  payloadHash: string;
  credentials: SigV4Credentials;
  at: Date;
}

function urlOf(origin: string, path: string, query: readonly (readonly [string, string])[]): string {
  const qs = canonicalQuery(query);
  return `${origin}${canonicalPath(path)}${qs ? `?${qs}` : ""}`;
}

/** A header-signed request: its URL, and the headers to send with it (Authorization included; `host` left to fetch). */
export function signRequest(input: SignedRequestInput): { url: string; headers: Record<string, string> } {
  const host = new URL(input.origin).host;
  const query = input.query ?? [];
  const sent: Record<string, string> = {
    ...input.headers,
    "x-amz-date": amzDate(input.at),
    "x-amz-content-sha256": input.payloadHash,
  };
  const { canonical, signedHeaders } = canonicalRequest({
    method: input.method,
    path: input.path,
    query,
    headers: { ...sent, host },
    payloadHash: input.payloadHash,
  });
  const signature = signCanonical(canonical, input.at, input.credentials);
  const credential = `${input.credentials.accessKeyId}/${credentialScope(input.at, input.credentials)}`;
  return {
    url: urlOf(input.origin, input.path, query),
    headers: {
      ...sent,
      authorization: `${SIGV4_ALGORITHM} Credential=${credential}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export interface PresignInput {
  method: string;
  origin: string;
  path: string;
  /** Extra query (response-content-disposition, …): signed. */
  query?: readonly (readonly [string, string])[];
  /** Headers the request must carry exactly (content-type, content-length): signed with host. */
  headers?: Readonly<Record<string, string>>;
  credentials: SigV4Credentials;
  /** The signing time (X-Amz-Date): the link works from then for `expiresSeconds`. */
  at: Date;
  /** 1 to 604800 (7 days). */
  expiresSeconds: number;
}

/** A presigned URL (query-string authentication, UNSIGNED-PAYLOAD). */
export function presignUrl(input: PresignInput): string {
  if (!Number.isInteger(input.expiresSeconds) || input.expiresSeconds < 1 || input.expiresSeconds > 604_800) {
    throw new RangeError("presignUrl: expiresSeconds must be 1 to 604800");
  }
  const host = new URL(input.origin).host;
  const signedHeaderNames = ["host", ...Object.keys(input.headers ?? {}).map((h) => h.toLowerCase())].sort();
  const query: [string, string][] = [
    ...(input.query ?? []).map(([k, v]) => [k, v] as [string, string]),
    ["X-Amz-Algorithm", SIGV4_ALGORITHM],
    ["X-Amz-Credential", `${input.credentials.accessKeyId}/${credentialScope(input.at, input.credentials)}`],
    ["X-Amz-Date", amzDate(input.at)],
    ["X-Amz-Expires", String(input.expiresSeconds)],
    ["X-Amz-SignedHeaders", signedHeaderNames.join(";")],
  ];
  const { canonical } = canonicalRequest({
    method: input.method,
    path: input.path,
    query,
    headers: { ...input.headers, host },
    payloadHash: UNSIGNED_PAYLOAD,
  });
  const signature = signCanonical(canonical, input.at, input.credentials);
  return urlOf(input.origin, input.path, [...query, ["X-Amz-Signature", signature]]);
}
