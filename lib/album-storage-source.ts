/**
 * Where the browser reaches the event album's files (Cloudflare R2; lib/server/object-storage.ts): for the
 * Content Security Policy (lib/csp.ts, built in proxy.ts). A leaf module, so the proxy loads nothing else. Reads
 * only R2_ACCOUNT_ID and R2_BUCKET (neither is a secret); never the key.
 */

/** A Cloudflare account id. */
export const R2_ACCOUNT_ID_PATTERN = /^[0-9a-f]{32}$/;
/** R2's bucket names: 3–63 of [a-z0-9-], not starting or ending with "-". */
export const R2_BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/**
 * The bucket's path on R2's S3 host (https://{account}.r2.cloudflarestorage.com/{bucket}/) when R2_ACCOUNT_ID and
 * R2_BUCKET are set and valid; undefined otherwise (nothing is added to the policy).
 */
export function albumStorageSource(env: Record<string, string | undefined> = process.env): string | undefined {
  const account = env.R2_ACCOUNT_ID?.trim().toLowerCase();
  const bucket = env.R2_BUCKET?.trim();
  if (!account || !bucket || !R2_ACCOUNT_ID_PATTERN.test(account) || !R2_BUCKET_PATTERN.test(bucket)) return undefined;
  return `https://${account}.r2.cloudflarestorage.com/${bucket}/`;
}
