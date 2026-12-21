/**
 * The logic behind `npm run webhook-events` (scripts/check-webhook-events.ts):
 * a read-only check that the Stripe webhook endpoints pointing at this app
 * (`/api/stripe/webhook`, or exactly `--url`) subscribe to the payment intent
 * events the native app's checkout needs (docs/architecture.md, "App
 * checkout"; docs/DEPLOYMENT.md, before setting APP_PAYMENT_SHEET=1):
 * `payment_intent.succeeded` (fulfils an app payment), `payment_intent.canceled`
 * (fails its order) and `payment_intent.payment_failed` (counts its declines:
 * the card-testing limits).
 *
 * Read-only by construction: the only Stripe call it can make is listing
 * webhook endpoints (WebhookEndpointsClient has nothing else), so it never
 * creates, updates or deletes anything. A restricted key with only
 * "Webhook Endpoints: Read" is all it needs.
 *
 * Kept free of process/env/network so tests/webhook-events.test.ts can run it
 * against a fake client. The key's value is never printed (only the variable
 * it came from and its kind); every printed line goes through the shared
 * redactor (scripts/redact-secrets.ts), and an argument that looks like a key
 * is refused unechoed.
 */
import { describeKey, type KeyInfo, redact } from "./payment-domains";
import { echoable, looksSecret, redacting, ROTATE_ADVICE, showArg } from "./redact-secrets";

/** The key the script prefers: a restricted key allowed only to read webhook endpoints. */
export const WEBHOOKS_KEY_ENV = "STRIPE_WEBHOOKS_KEY";
/** Its fallback: the app's own secret key (e.g. from .env.local). */
export const FALLBACK_KEY_ENV = "STRIPE_SECRET_KEY";

/** The events the app checkout needs on every endpoint that reaches the app (lib/server/handlers/orders.ts, stripeWebhook). */
export const REQUIRED_EVENTS = [
  "payment_intent.succeeded",
  "payment_intent.canceled",
  "payment_intent.payment_failed",
] as const;

/** The app's webhook route: an endpoint whose URL has this path is one of ours (unless --url narrows it). */
export const WEBHOOK_PATH = "/api/stripe/webhook";

export type WebhookEndpoint = { id: string; url: string; status: string; livemode: boolean; enabled_events: string[] };

/** The slice of `stripe.webhookEndpoints` the script uses: listing only. */
export interface WebhookEndpointsClient {
  list(params: { limit: number; starting_after?: string }): PromiseLike<{ data: WebhookEndpoint[]; has_more: boolean }>;
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

export type Mode = KeyInfo["mode"];
export type ParsedArgs = { ok: true; action: "check"; mode: Mode; url: string | null } | { ok: true; action: "help" } | { ok: false; errors: string[] };

export const USAGE = [
  "Usage:",
  "  npm run webhook-events -- --mode test|live [--url https://host/api/stripe/webhook]",
  "",
  "Read-only: lists the account's webhook endpoints and checks that every enabled one for this app",
  `(path ${WEBHOOK_PATH}, or exactly --url) subscribes to ${REQUIRED_EVENTS.join(", ")}.`,
  `Key: ${WEBHOOKS_KEY_ENV} (preferred: a restricted key with Webhook Endpoints: Read only), else ${FALLBACK_KEY_ENV}.`,
  "--mode must be the key's mode: run once with a test key and once with a live key.",
  "Exits non-zero unless at least one enabled endpoint matches and every enabled one has all three events.",
].join("\n");

function parseUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: `${showArg(raw)} isn't a URL (e.g. https://sheltuh.com.au${WEBHOOK_PATH}).` };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "--url must be an https:// URL: Stripe only sends live events to HTTPS." };
  return { ok: true, url: url.href };
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  if (argv.some(looksSecret)) return { ok: false, errors: [ROTATE_ADVICE] };
  const errors: string[] = [];
  let mode: Mode | undefined;
  let url: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { ok: true, action: "help" };
    const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    if (flag === "--mode" || flag === "--url") {
      const value = inline ?? argv[++i];
      if (value === undefined) {
        errors.push(`${flag} needs a value.`);
        continue;
      }
      if (flag === "--mode") {
        if (value === "test" || value === "live") mode = value;
        else errors.push(`--mode must be test or live, not ${showArg(value)}.`);
      } else {
        const parsed = parseUrl(value);
        if (parsed.ok) url = parsed.url;
        else errors.push(parsed.reason);
      }
      continue;
    }
    errors.push(echoable(arg) ? `Unknown argument ${arg}.` : `Unknown argument: ${showArg(arg)}.`);
  }
  if (errors.length === 0 && !mode) errors.push("Give --mode test or --mode live (the mode you mean to check).");
  if (errors.length > 0 || !mode) return { ok: false, errors: [...new Set(errors)] };
  return { ok: true, action: "check", mode, url };
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

export type Print = (line: string) => void;

/** Every webhook endpoint on the account, page by page (Stripe's maximum page of 100). */
async function listAll(client: WebhookEndpointsClient): Promise<WebhookEndpoint[]> {
  const all: WebhookEndpoint[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await client.list({ limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    all.push(...page.data);
    if (!page.has_more || page.data.length === 0) return all;
    startingAfter = page.data[page.data.length - 1].id;
  }
}

function isOurs(endpoint: WebhookEndpoint, url: string | null): boolean {
  if (url) return endpoint.url === url;
  try {
    return new URL(endpoint.url).pathname.replace(/\/+$/, "") === WEBHOOK_PATH;
  } catch {
    return false;
  }
}

/** The required events an endpoint doesn't get (`*` is every event). */
export function missingEvents(endpoint: WebhookEndpoint): string[] {
  if (endpoint.enabled_events.includes("*")) return [];
  return REQUIRED_EVENTS.filter((event) => !endpoint.enabled_events.includes(event));
}

export type RunOptions = { client: WebhookEndpointsClient; mode: Mode; url: string | null; key: string; print: Print };

/** Reports each of the app's endpoints; resolves to the exit code (0 only if the app checkout's events all arrive). */
export async function runWebhookEvents({ client, mode, url, key, print: rawPrint }: RunOptions): Promise<number> {
  const print = redacting(rawPrint);
  const keyInfo = describeKey(key);
  if (!keyInfo) {
    print("The key isn't a Stripe secret (sk_…) or restricted (rk_…) key.");
    return 1;
  }
  if (keyInfo.mode !== mode) {
    print(`The key is a ${keyInfo.mode}-mode key, but --mode is ${mode}: use a ${mode}-mode key to check ${mode} mode.`);
    return 1;
  }
  let endpoints: WebhookEndpoint[];
  try {
    endpoints = await listAll(client);
  } catch (err) {
    print(`Stripe refused the request: ${redact(err instanceof Error ? err.message : String(err), key)}`);
    return 1;
  }
  const ours = endpoints.filter((endpoint) => isOurs(endpoint, url));
  const target = url ?? `any URL with path ${WEBHOOK_PATH}`;
  if (ours.length === 0) {
    print(`No ${mode}-mode webhook endpoint for ${target} (${endpoints.length} endpoint(s) on the account).`);
    return 1;
  }
  const problems: string[] = [];
  let enabled = 0;
  for (const endpoint of ours) {
    print(`${endpoint.url} (${endpoint.id}, ${endpoint.livemode ? "live" : "test"} mode): ${endpoint.status}`);
    if (endpoint.livemode !== (mode === "live")) {
      print(`  warning: Stripe says this endpoint is ${endpoint.livemode ? "live" : "test"} mode, not ${mode}`);
      problems.push(endpoint.id);
    }
    if (endpoint.status !== "enabled") {
      print("  disabled: it receives nothing (not counted)");
      continue;
    }
    enabled += 1;
    const missing = missingEvents(endpoint);
    for (const event of REQUIRED_EVENTS) print(`  ${event}: ${missing.includes(event) ? "MISSING" : "subscribed"}`);
    if (missing.length > 0) problems.push(endpoint.id);
  }
  if (enabled === 0) {
    print(`No enabled ${mode}-mode webhook endpoint for ${target}.`);
    return 1;
  }
  if (problems.length > 0) {
    print(`Not ready in ${mode} mode: ${[...new Set(problems)].join(", ")}.`);
    print("Add the missing events in Stripe → Developers → Webhooks (this script changes nothing), then run it again.");
    return 1;
  }
  print(`Ready in ${mode} mode: ${enabled} enabled endpoint(s) get ${REQUIRED_EVENTS.join(", ")}.`);
  return 0;
}

export type MainOptions = {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  makeClient: (key: string) => WebhookEndpointsClient;
  print: Print;
  printError: Print;
};

/** The whole command: arguments, the key from the environment, then runWebhookEvents. Resolves to the exit code. */
export async function main({ argv, env, makeClient, print: rawPrint, printError: rawPrintError }: MainOptions): Promise<number> {
  const print = redacting(rawPrint);
  const printError = redacting(rawPrintError);
  const args = parseArgs(argv);
  if (args.ok && args.action === "help") {
    print(USAGE);
    return 0;
  }
  if (!args.ok) {
    for (const error of args.errors) printError(error);
    printError(USAGE);
    return 1;
  }
  const keyEnv = env[WEBHOOKS_KEY_ENV] ? WEBHOOKS_KEY_ENV : FALLBACK_KEY_ENV;
  const key = env[keyEnv]?.trim() ?? "";
  if (!key) {
    printError(`Missing ${WEBHOOKS_KEY_ENV} (or ${FALLBACK_KEY_ENV}).`);
    return 1;
  }
  const keyInfo = describeKey(key);
  if (!keyInfo) {
    printError(`${keyEnv} isn't a Stripe secret (sk_…) or restricted (rk_…) key.`);
    return 1;
  }
  print(`Using ${keyEnv}: a ${keyInfo.restricted ? "restricted" : "secret"} ${keyInfo.mode}-mode key (read-only use: listing webhook endpoints).`);
  try {
    return await runWebhookEvents({ client: makeClient(key), mode: args.mode, url: args.url, key, print });
  } catch (err) {
    printError(redact(err instanceof Error ? err.message : String(err), key));
    return 1;
  }
}
