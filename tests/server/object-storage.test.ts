import { describe, expect, it } from "vitest";
import { albumStorageSource } from "@/lib/album-storage-source";
import { contentSecurityPolicy } from "@/lib/csp";
import { assertKey, createObjectStorage, failedDeleteKeys, ObjectStorageError } from "@/lib/server/object-storage";
import {
  canonicalPath,
  canonicalRequest,
  presignUrl,
  sha256Hex,
  signCanonical,
  signingKey,
  signRequest,
  uriEncode,
} from "@/lib/server/sigv4";
import { FAKE_R2_ENV, FAKE_R2_ORIGIN, FakeR2 } from "./helpers/fake-r2";

/**
 * lib/server/sigv4.ts against AWS's own published examples (no SDK, so these
 * are what shows the signing is right), and lib/server/object-storage.ts's
 * client against an in-memory bucket.
 */

// The Signature Version 4 test suite's credentials and request time
// (docs.aws.amazon.com, "Signature Version 4 test suite": get-vanilla, get-vanilla-query-order-key-case, post-vanilla).
const SUITE = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", region: "us-east-1", service: "service" };
const SUITE_AT = new Date("2015-08-30T12:36:00Z");
const SUITE_HEADERS = { Host: "example.amazonaws.com", "X-Amz-Date": "20150830T123600Z" };

// Amazon S3's examples ("Authenticating Requests: Using the Authorization Header" and "…Query Parameters").
const S3 = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", service: "s3" };
const S3_AT = new Date("2013-05-24T00:00:00Z");
const S3_ORIGIN = "https://examplebucket.s3.amazonaws.com";

describe("SigV4 (AWS's test vectors)", () => {
  it("get-vanilla", () => {
    const { canonical, signedHeaders } = canonicalRequest({ method: "GET", path: "/", query: [], headers: SUITE_HEADERS, payloadHash: sha256Hex("") });
    expect(signedHeaders).toBe("host;x-amz-date");
    expect(signCanonical(canonical, SUITE_AT, SUITE)).toBe("5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31");
  });

  it("get-vanilla-query-order-key-case (parameters sorted)", () => {
    const { canonical } = canonicalRequest({
      method: "GET",
      path: "/",
      query: [
        ["Param2", "value2"],
        ["Param1", "value1"],
      ],
      headers: SUITE_HEADERS,
      payloadHash: sha256Hex(""),
    });
    expect(signCanonical(canonical, SUITE_AT, SUITE)).toBe("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500");
  });

  it("post-vanilla", () => {
    const { canonical } = canonicalRequest({ method: "POST", path: "/", query: [], headers: SUITE_HEADERS, payloadHash: sha256Hex("") });
    expect(signCanonical(canonical, SUITE_AT, SUITE)).toBe("5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b");
  });

  it("derives the signing key as AWS's example does", () => {
    expect(signingKey("wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "20120215", "us-east-1", "iam").toString("hex")).toBe(
      "f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d",
    );
  });

  it("S3: GET Object with a Range header", () => {
    const { headers } = signRequest({
      method: "GET",
      origin: S3_ORIGIN,
      path: "/test.txt",
      headers: { range: "bytes=0-9" },
      payloadHash: sha256Hex(""),
      credentials: S3,
      at: S3_AT,
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("S3: PUT Object (a $ in the key, a body, a storage class)", () => {
    const { headers } = signRequest({
      method: "PUT",
      origin: S3_ORIGIN,
      path: "/test$file.text",
      headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
      payloadHash: sha256Hex("Welcome to Amazon S3."),
      credentials: S3,
      at: S3_AT,
    });
    expect(headers.authorization).toContain("Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  });

  it("S3: a presigned GET", () => {
    const url = new URL(presignUrl({ method: "GET", origin: S3_ORIGIN, path: "/test.txt", credentials: S3, at: S3_AT, expiresSeconds: 86400 }));
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Credential")).toBe("AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request");
    expect(url.searchParams.get("X-Amz-Date")).toBe("20130524T000000Z");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("86400");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Signature")).toBe("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
  });

  it("encodes as SigV4 says: unreserved characters kept, everything else %XX upper case; S3 paths keep their slashes", () => {
    expect(uriEncode("a-b_c.d~e f/g+h=")).toBe("a-b_c.d~e%20f%2Fg%2Bh%3D");
    expect(uriEncode("é")).toBe("%C3%A9");
    expect(canonicalPath("/bucket/p/a b/full.jpg")).toBe("/bucket/p/a%20b/full.jpg");
  });

  it("refuses a presigned lifetime outside 1 second to 7 days", () => {
    const base = { method: "GET", origin: S3_ORIGIN, path: "/x", credentials: S3, at: S3_AT };
    expect(() => presignUrl({ ...base, expiresSeconds: 0 })).toThrow();
    expect(() => presignUrl({ ...base, expiresSeconds: 604801 })).toThrow();
  });
});

describe("object storage (R2)", () => {
  it("is off unless all four variables are set and the account id and bucket are well formed", () => {
    expect(createObjectStorage({})).toBeUndefined();
    expect(createObjectStorage({ ...FAKE_R2_ENV, R2_SECRET_ACCESS_KEY: undefined })).toBeUndefined();
    expect(createObjectStorage({ ...FAKE_R2_ENV, R2_ACCESS_KEY_ID: " " })).toBeUndefined();
    expect(createObjectStorage({ ...FAKE_R2_ENV, R2_ACCOUNT_ID: "not-an-account" })).toBeUndefined();
    expect(createObjectStorage({ ...FAKE_R2_ENV, R2_BUCKET: "Bad_Bucket" })).toBeUndefined();
    expect(createObjectStorage({ ...FAKE_R2_ENV })?.browserSource).toBe(`${FAKE_R2_ORIGIN}/${FAKE_R2_ENV.R2_BUCKET}/`);
  });

  it("presigns a PUT locked to the type and exact size, path-style, without the secret in it", () => {
    const { storage } = new FakeR2();
    const at = new Date("2027-01-10T10:20:30Z");
    const put = storage.presignPut("staged/e/u/x", "image/jpeg", 12345, 900, at);
    const url = new URL(put.url);
    expect(url.origin).toBe(FAKE_R2_ORIGIN);
    expect(url.pathname).toBe(`/${FAKE_R2_ENV.R2_BUCKET}/staged/e/u/x`);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Credential")).toBe("test-access-key-id/20270110/auto/s3/aws4_request");
    expect(put.headers).toEqual({ "content-type": "image/jpeg" });
    expect(put.url).not.toContain(FAKE_R2_ENV.R2_SECRET_ACCESS_KEY);
  });

  it("presigns the same GET for the same signing time, and a download with its file name", () => {
    const { storage } = new FakeR2();
    const signedAt = new Date("2027-01-10T10:00:00Z");
    const a = storage.presignGet("p/e/x/full.jpg", { signedAt, expiresSeconds: 7200 });
    const b = storage.presignGet("p/e/x/full.jpg", { signedAt, expiresSeconds: 7200 });
    expect(a).toBe(b);
    const download = new URL(
      storage.presignGet("p/e/x/full.jpg", {
        signedAt,
        expiresSeconds: 600,
        download: { filename: "sheltuh-gig-3.jpg", contentType: "image/jpeg" },
      }),
    );
    expect(download.searchParams.get("response-content-disposition")).toBe('attachment; filename="sheltuh-gig-3.jpg"');
    expect(download.searchParams.get("response-content-type")).toBe("image/jpeg");
  });

  it("writes, reads (capped), heads and deletes through the S3 API, signed", async () => {
    const r2 = new FakeR2();
    await r2.storage.put("p/e/x/full.jpg", new Uint8Array([1, 2, 3]), "image/jpeg", "private, max-age=60");
    expect(r2.objects.get("p/e/x/full.jpg")).toMatchObject({ contentType: "image/jpeg", cacheControl: "private, max-age=60" });
    expect(await r2.storage.head("p/e/x/full.jpg")).toEqual({ size: 3 });
    expect(await r2.storage.head("p/e/x/none.jpg")).toBeNull();
    expect(await r2.storage.get("p/e/x/full.jpg", 3)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await r2.storage.get("p/e/x/full.jpg", 2)).toBe("too_large");
    expect(await r2.storage.get("p/e/x/none.jpg", 10)).toBe("missing");
    r2.undeletable.add("p/e/y/full.jpg");
    r2.upload("p/e/y/full.jpg", new Uint8Array([9]));
    expect(await r2.storage.remove(["p/e/x/full.jpg", "p/e/y/full.jpg"])).toEqual(["p/e/y/full.jpg"]);
    expect(r2.keys()).toEqual(["p/e/y/full.jpg"]);
  });

  it("fails as ObjectStorageError, never quoting a key, a URL or the secret", async () => {
    const r2 = new FakeR2();
    r2.failing.add("get");
    const err = await r2.storage.get("p/e/x/full.jpg", 10).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ObjectStorageError);
    expect((err as Error).message).toBe("Album storage get failed (HTTP 500).");
    const offline = createObjectStorage({ ...FAKE_R2_ENV }, async () => {
      throw new Error(`fetch failed for ${FAKE_R2_ORIGIN}/secret-path`);
    });
    const down = await offline!.head("p/e/x/full.jpg").catch((e: unknown) => e);
    expect((down as Error).message).toBe("Album storage head failed.");
  });

  it("only takes the keys the album makes", () => {
    for (const key of ["../x", "p//x", "P/x", "/p/x", "p/x?y", "p/x y"]) expect(() => assertKey(key)).toThrow(ObjectStorageError);
    expect(() => assertKey("staged/0a/0b/0c")).not.toThrow();
  });

  it("reads DeleteObjects' errors", () => {
    expect(failedDeleteKeys("<DeleteResult><Error><Key>p/a&amp;b</Key><Code>X</Code></Error></DeleteResult>")).toEqual(["p/a&b"]);
    expect(failedDeleteKeys("<DeleteResult></DeleteResult>")).toEqual([]);
    expect(failedDeleteKeys('<?xml version="1.0"?><DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/>')).toEqual([]);
    // Not a DeleteResult: nothing can be taken as deleted.
    for (const body of ["", "<html>Bad gateway</html>", "<DeleteResultX/>", "<Error><Code>X</Code></Error>"]) {
      expect(failedDeleteKeys(body), body).toBeNull();
    }
  });

  it("a 200 to DeleteObjects that isn't a DeleteResult fails the whole batch (nothing taken as deleted)", async () => {
    const storage = createObjectStorage({ ...FAKE_R2_ENV }, async () => new Response("<html>ok</html>", { status: 200 }));
    const err = await storage!.remove(["p/e/x/full.jpg", "p/e/x/thumb.webp"]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ObjectStorageError);
    expect((err as Error).message).toBe("Album storage remove failed (HTTP 200).");
  });

  it("the CSP names the configured bucket (path source) for images and uploads, and nothing without it", () => {
    const base = { nonce: "n", themeScriptHash: "'sha256-x'", isDev: false, secure: true };
    const source = albumStorageSource({ ...FAKE_R2_ENV });
    expect(source).toBe(`${FAKE_R2_ORIGIN}/${FAKE_R2_ENV.R2_BUCKET}/`);
    const policy = contentSecurityPolicy({ ...base, albumStorageSource: source });
    const directive = (name: string) => policy.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
    expect(directive("img-src")).toContain(source);
    expect(directive("connect-src")).toContain(source);
    expect(directive("media-src")).not.toContain("r2.cloudflarestorage.com");
    expect(contentSecurityPolicy(base)).not.toContain("r2.cloudflarestorage.com");
    expect(contentSecurityPolicy({ ...base, albumStorageSource: "https://evil.example/" })).not.toContain("evil.example");
    expect(albumStorageSource({ R2_ACCOUNT_ID: "x", R2_BUCKET: "b" })).toBeUndefined();
  });
});
