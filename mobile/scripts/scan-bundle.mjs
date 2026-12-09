// Fails when an exported JavaScript bundle holds anything shaped like a server-only key: the app's JavaScript
// is readable by anyone who has the app, so only the Supabase publishable key may be in it.
//
// Scan a plain-JavaScript export (`expo export --no-bytecode`): Hermes bytecode packs its strings with no
// separators, so a key's end can't be told there, and supabase-js itself holds the bare prefix "sb_secret_"
// (it checks a key's kind), which is why each pattern needs key characters after the prefix.
// The patterns are in secret-patterns.json, shared with app.config.ts's check of the build's EXPO_PUBLIC_ values.
// Usage: node scripts/scan-bundle.mjs dist-js
import { Buffer } from "node:buffer";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PATTERNS = JSON.parse(readFileSync(new URL("./secret-patterns.json", import.meta.url), "utf8")).map(
  ({ name, pattern }) => ({ name, pattern: new RegExp(pattern) }),
);

/** The payload of each JWT in the text (anything shaped like one whose payload isn't JSON is skipped). */
function jwtPayloads(text) {
  const found = [];
  for (const match of text.matchAll(/eyJ[A-Za-z0-9_-]+\.(eyJ[A-Za-z0-9_-]+)\.[A-Za-z0-9_-]*/g)) {
    try {
      const payload = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8"));
      if (payload && typeof payload === "object") found.push(payload);
    } catch {
      // Not a JWT after all.
    }
  }
  return found;
}

/** `"role": "service_role"`: Supabase's legacy all-powerful key. */
const isServiceRole = (payload) => payload.role === "service_role";

/**
 * `"aud": "https://appleid.apple.com"`: a Sign in with Apple client secret (signed with the team's .p8 key; Supabase
 * holds the website's, and the server would hold one to revoke tokens). Never in the app.
 */
const isAppleClientSecret = (payload) =>
  payload.aud === "https://appleid.apple.com" || (Array.isArray(payload.aud) && payload.aud.includes("https://appleid.apple.com"));

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: node scripts/scan-bundle.mjs <export dir>");
  process.exit(2);
}

function files(at) {
  return readdirSync(at).flatMap((name) => {
    const full = path.join(at, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const scanned = files(dir).filter((file) => /\.(js|map|json)$/.test(file));
const bundles = scanned.filter((file) => file.endsWith(".js"));
if (bundles.length === 0) {
  console.error(`No JavaScript bundles under ${dir}: run expo export --no-bytecode first.`);
  process.exit(2);
}
const found = [];
for (const file of scanned) {
  const text = readFileSync(file, "utf8");
  for (const { name, pattern } of PATTERNS) if (pattern.test(text)) found.push(`${path.relative(dir, file)}: ${name}`);
  const payloads = jwtPayloads(text);
  if (payloads.some(isServiceRole)) found.push(`${path.relative(dir, file)}: Supabase service_role JWT`);
  if (payloads.some(isAppleClientSecret)) found.push(`${path.relative(dir, file)}: Sign in with Apple client secret JWT`);
}
if (found.length > 0) {
  console.error(`Server-only keys in the bundle:\n  ${found.join("\n  ")}`);
  process.exit(1);
}
console.log(`No server-only keys in ${scanned.length} files (${bundles.length} bundles).`);
