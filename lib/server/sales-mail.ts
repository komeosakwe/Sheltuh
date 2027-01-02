import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isPlainEmailAddress } from "./email-address";

/**
 * Reading the team's Gmail for the sales tracker (docs/architecture/sales-tracker.md,
 * "Sales tracker: Gmail"). Server only, and read-only: the one permission
 * asked for is gmail.readonly, so nothing here can send, change or delete an
 * email. Google's refresh token is encrypted before it's stored, bound to its
 * mailbox. Never log an address, a subject, any text, a token or Google's
 * error bodies: errors carry a fixed reason only (SalesMailError).
 */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const TIMEOUT_MS = 8_000;
/** How long an admin has to finish on Google's page. */
const STATE_TTL_MS = 10 * 60_000;
/** Longest email text read: what a reply says is at its top. */
export const MAX_MAIL_TEXT = 4_000;

/** `revoked`: Google no longer accepts the mailbox's token, so it must be linked again. */
export class SalesMailError extends Error {
  constructor(readonly reason: string, readonly revoked = false) {
    super(`Gmail unavailable (${reason})`);
    this.name = "SalesMailError";
  }
}

export interface MailSummary {
  id: string;
  /** The Message-ID header, hashed: the same email has it in every mailbox. */
  key: string;
  at: Date;
  /** Sent from this mailbox. */
  sent: boolean;
  from: string;
  /** To, Cc and Bcc, lower case. */
  to: string[];
  /** The first To address's display name. */
  toName: string;
  subject: string;
  snippet: string;
  automatic: boolean;
  /** Sent, and written in Gmail itself (its website or app): the rest was sent through it by other software, as the site's emails are. */
  typed: boolean;
  /** An answer to another email. */
  answer: boolean;
  /** The addresses a bounce says it couldn't reach. */
  failed: string[];
}

export interface Mailbox {
  /** Ids of the emails a Gmail search finds, newest first, at most `max`. */
  search(query: string, max: number): Promise<string[]>;
  /** Headers only, or null when the email is gone or a draft. */
  summary(id: string): Promise<MailSummary | null>;
  /** The email's own words, without the quoted conversation, at most MAX_MAIL_TEXT. Null when it's gone. */
  text(id: string): Promise<string | null>;
}

export interface SalesMail {
  /** Google's page for this admin to allow reading, and nothing else. */
  authUrl(adminId: string, redirectUri: string): string;
  /** After Google's page: the mailbox's address and its encrypted token. Null when the link wasn't this admin's, or is too old. */
  connect(adminId: string, code: string, state: string, redirectUri: string): Promise<{ email: string; token: string } | null>;
  open(email: string, encryptedToken: string): Promise<Mailbox>;
  /** Takes back Google's permission. Best effort: false when Google couldn't be asked. */
  revoke(email: string, encryptedToken: string): Promise<boolean>;
}

type Fetch = typeof fetch;

/** Off (undefined) unless all three are set and the key is 32 bytes. */
export function createSalesMail(env: Readonly<Record<string, string | undefined>>, fetchImpl: Fetch = fetch): SalesMail | undefined {
  const clientId = env.SALES_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.SALES_GOOGLE_CLIENT_SECRET?.trim();
  const keyText = env.SALES_MAIL_KEY?.trim();
  if (!clientId || !clientSecret || !keyText) return undefined;
  const master = Buffer.from(keyText, "base64");
  if (master.length !== 32) {
    console.error("SALES_MAIL_KEY isn't 32 bytes in base64: the sales tracker's Gmail link is off.");
    return undefined;
  }
  const derive = (use: string) => createHmac("sha256", master).update(`sales-mail:${use}`).digest();
  const [tokenKey, stateKey, verifierKey] = [derive("token"), derive("state"), derive("verifier")];

  const seal = (email: string, token: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", tokenKey, iv);
    cipher.setAAD(Buffer.from(email));
    const sealed = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    return ["v1", ...[iv, cipher.getAuthTag(), sealed].map((part) => part.toString("base64url"))].join(".");
  };
  const unseal = (email: string, sealed: string) => {
    try {
      const [version, iv, tag, data] = sealed.split(".");
      if (version !== "v1") throw new Error();
      const decipher = createDecipheriv("aes-256-gcm", tokenKey, Buffer.from(iv, "base64url"), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(email));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      // The key was changed: the mailbox has to be linked again.
      throw new SalesMailError("token_unreadable", true);
    }
  };

  const sign = (adminId: string, body: string) => createHmac("sha256", stateKey).update(`${adminId}\n${body}`).digest("base64url");
  // PKCE without storing anything: the verifier follows from the state and a key only the server has.
  const verifierOf = (state: string) => createHmac("sha256", verifierKey).update(state).digest("base64url");
  const stateIsGood = (adminId: string, state: string) => {
    const [nonce, expires, signature, ...rest] = state.split(".");
    if (!nonce || !signature || rest.length > 0 || !/^\d{13}$/.test(expires ?? "") || Number(expires) < Date.now()) return false;
    const [given, right] = [Buffer.from(signature), Buffer.from(sign(adminId, `${nonce}.${expires}`))];
    return given.length === right.length && timingSafeEqual(given, right);
  };

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "error" });
    } catch (err) {
      throw new SalesMailError(err instanceof Error && err.name === "TimeoutError" ? "timeout" : "network");
    }
  }
  const readJson = async (res: Response): Promise<Record<string, unknown>> => {
    const body: unknown = await res.json().catch(() => null);
    if (typeof body !== "object" || body === null) throw new SalesMailError("bad_response");
    return body as Record<string, unknown>;
  };

  async function tokenRequest(fields: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await send("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, ...fields }).toString(),
    });
    const body = await readJson(res);
    if (!res.ok) throw new SalesMailError(`token_${res.status}`, body.error === "invalid_grant");
    if (typeof body.access_token !== "string") throw new SalesMailError("bad_response");
    return body;
  }

  async function gmail(path: string, accessToken: string): Promise<Record<string, unknown> | null> {
    const res = await send(`${GMAIL}${path}`, { headers: { authorization: `Bearer ${accessToken}` } });
    if (res.ok) return readJson(res);
    await res.body?.cancel().catch(() => {});
    if (res.status === 404) return null;
    // Not `revoked`, even for a 401: the access token is minutes old, and Google says so itself when a mailbox's token is no good.
    throw new SalesMailError(`http_${res.status}`);
  }

  return {
    authUrl(adminId, redirectUri) {
      const body = `${randomBytes(16).toString("base64url")}.${Date.now() + STATE_TTL_MS}`;
      const state = `${body}.${sign(adminId, body)}`;
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: GMAIL_SCOPE,
        // A refresh token, every time.
        access_type: "offline",
        prompt: "consent select_account",
        state,
        code_challenge: createHash("sha256").update(verifierOf(state)).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },
    async connect(adminId, code, state, redirectUri) {
      if (!stateIsGood(adminId, state)) return null;
      const tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifierOf(state) });
      const granted = typeof tokens.scope === "string" ? tokens.scope.split(" ") : [];
      if (typeof tokens.refresh_token !== "string" || !granted.includes(GMAIL_SCOPE)) throw new SalesMailError("not_granted");
      const profile = await gmail("/profile", tokens.access_token as string);
      const email = typeof profile?.emailAddress === "string" ? profile.emailAddress.toLowerCase() : "";
      if (!isPlainEmailAddress(email)) throw new SalesMailError("bad_response");
      return { email, token: seal(email, tokens.refresh_token) };
    },
    async open(email, encryptedToken) {
      const tokens = await tokenRequest({ grant_type: "refresh_token", refresh_token: unseal(email, encryptedToken) });
      return createMailbox((path) => gmail(path, tokens.access_token as string), email.slice(email.lastIndexOf("@") + 1));
    },
    async revoke(email, encryptedToken) {
      try {
        const res = await send("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: unseal(email, encryptedToken) }).toString(),
        });
        await res.body?.cancel().catch(() => {});
        // 400: it had already been taken back.
        return res.ok || res.status === 400;
      } catch {
        return false;
      }
    },
  };
}

const HEADERS = ["From", "To", "Cc", "Bcc", "Subject", "Message-ID", "Auto-Submitted", "X-Autoreply", "X-Failed-Recipients", "List-Unsubscribe", "List-Id", "Precedence", "In-Reply-To", "References"];
/** The most of a header or a body that's looked at. Every pattern below takes time in step with the length, whatever is in it. */
const MAX_HEADER = 50_000;
const MAX_BODY = 200_000;

/**
 * An address header without its quoted names and (comments): either can hold
 * an address that isn't the sender's. One that never closes takes the rest
 * with it, so what's left is never a guess.
 */
function withoutQuotes(header: string): string {
  let out = "";
  let quoted = false;
  let comments = 0;
  for (let i = 0; i < header.length; i += 1) {
    const c = header[i];
    if (c === "\\" && (quoted || comments > 0)) i += 1;
    else if (quoted) quoted = c !== '"';
    else if (c === "(") comments += 1;
    else if (c === ")") comments = Math.max(0, comments - 1);
    else if (comments > 0) continue;
    else if (c === '"') quoted = true;
    else out += c;
  }
  return out;
}

/** The plain addresses in a From, To or Cc header, lower case. */
export function addressesIn(header: string): string[] {
  const words = withoutQuotes(header).toLowerCase().split(/[\s<>,;:]+/);
  // One can be in single quotes. An apostrophe inside is part of the address, never where another starts.
  return [...new Set(words.map((word) => word.replace(/^'|'$/g, "")).filter(isPlainEmailAddress))];
}

/** The one address an email is from: the last in angle brackets, so a name written as an address isn't taken for it. Empty when that isn't clear. */
export function senderOf(header: string): string {
  const plain = withoutQuotes(header);
  const open = plain.lastIndexOf("<");
  const found = addressesIn(open < 0 ? plain : plain.slice(open + 1).split(">")[0]);
  return found.length === 1 ? found[0] : "";
}

/** The first To address's display name, if it has a plain one. */
function firstNameIn(header: string): string {
  const name = header.slice(0, Math.max(0, header.indexOf("<"))).trim().replace(/^"|"$/g, "");
  return /["@,]/.test(name) ? "" : name;
}

const clean = (text: string, max: number) =>
  text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).toWellFormed();

/** Whether an email someone sent us is one of many: a newsletter or a list. Through the team's own group address (`domain`) it's just an email. */
function isBulk(value: (name: string) => string, domain: string): boolean {
  const listId = value("list-id").toLowerCase();
  const list = listId.slice(listId.lastIndexOf("<") + 1).split(">")[0].trim();
  if (list === domain || list.endsWith(`.${domain}`)) return false;
  return Boolean(list || value("list-unsubscribe") || /^\s*(bulk|junk)\b/i.test(value("precedence")));
}

function createMailbox(get: (path: string) => Promise<Record<string, unknown> | null>, domain: string): Mailbox {
  return {
    async search(query, max) {
      const ids: string[] = [];
      let pageToken = "";
      do {
        const params = new URLSearchParams({ q: query, maxResults: String(Math.min(500, max - ids.length)) });
        if (pageToken) params.set("pageToken", pageToken);
        const page = await get(`/messages?${params}`);
        for (const item of Array.isArray(page?.messages) ? page.messages : []) {
          const id = (item as { id?: unknown } | null)?.id;
          if (typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)) ids.push(id);
        }
        pageToken = typeof page?.nextPageToken === "string" ? page.nextPageToken : "";
      } while (pageToken && ids.length < max);
      return ids.slice(0, max);
    },
    async summary(id) {
      const params = new URLSearchParams({ format: "metadata" });
      for (const name of HEADERS) params.append("metadataHeaders", name);
      const mail = await get(`/messages/${encodeURIComponent(id)}?${params}`);
      const labels = Array.isArray(mail?.labelIds) ? mail.labelIds : [];
      const at = new Date(Number(mail?.internalDate));
      if (!mail || labels.includes("DRAFT") || Number.isNaN(at.getTime())) return null;
      const headers = new Map<string, string>();
      const list = (mail.payload as { headers?: unknown } | undefined)?.headers;
      for (const header of Array.isArray(list) ? (list as { name?: unknown; value?: unknown }[]) : []) {
        if (typeof header?.name === "string" && typeof header.value === "string") headers.set(header.name.toLowerCase(), header.value.slice(0, MAX_HEADER));
      }
      const value = (name: string) => headers.get(name) ?? "";
      const to = value("to");
      const sent = labels.includes("SENT");
      const autoSubmitted = value("auto-submitted").trim().toLowerCase();
      return {
        id,
        key: createHash("sha256").update(value("message-id").trim() || `gmail:${id}`).digest("hex"),
        at,
        sent,
        from: senderOf(value("from")),
        to: [...new Set([...addressesIn(to), ...addressesIn(value("cc")), ...addressesIn(value("bcc"))])],
        toName: clean(firstNameIn(to), 200),
        subject: clean(value("subject"), 300),
        snippet: clean(typeof mail.snippet === "string" ? mail.snippet : "", 300),
        typed: sent && /@mail\.gmail\.com>?\s*$/i.test(value("message-id").slice(-100)),
        answer: value("in-reply-to").trim() !== "" || value("references").trim() !== "",
        // Gmail's own mail merge adds an unsubscribe link: one we sent is still from us.
        automatic: (autoSubmitted !== "" && !autoSubmitted.startsWith("no")) || headers.has("x-autoreply") || (!sent && isBulk(value, domain)),
        failed: addressesIn(value("x-failed-recipients")),
      };
    },
    async text(id) {
      const mail = await get(`/messages/${encodeURIComponent(id)}?format=full`);
      return mail ? ownWords(bodyOf(mail.payload)) : null;
    },
  };
}

interface Part {
  mimeType?: unknown;
  filename?: unknown;
  body?: { data?: unknown };
  parts?: unknown;
}

/** An email's text: its plain version, else its HTML one with the markup out. Attachments are never read. */
function bodyOf(payload: unknown): string {
  const found: { plain?: string; html?: string } = {};
  const walk = (value: unknown, depth: number) => {
    const part = value as Part | null;
    if (!part || depth > 10) return;
    if (!part.filename && typeof part.body?.data === "string") {
      // Cut before anything is parsed: base64 is a third longer than what it holds.
      const text = Buffer.from(part.body.data.slice(0, MAX_BODY * 2), "base64url").toString("utf8").slice(0, MAX_BODY);
      if (part.mimeType === "text/plain") found.plain ??= text;
      else if (part.mimeType === "text/html") found.html ??= text;
    }
    if (Array.isArray(part.parts)) for (const child of part.parts) walk(child, depth + 1);
  };
  walk(payload, 0);
  return found.plain?.trim() ? found.plain : htmlText(found.html ?? "");
}

/** What a page doesn't show, out: from each start tag to where it ends, or to the end when it never does. A head also ends where the body starts. */
const without = (html: string, [tag, end]: readonly [string, RegExp]) =>
  html
    .split(end)
    .map((piece) => piece.replace(new RegExp(`<${tag}\\b[\\s\\S]*`, "i"), " "))
    .join(" ");
const UNSEEN = [["style", /<\/style>/i], ["script", /<\/script>/i], ["head", /<\/head>|(?=<body\b)/i]] as const;

/** HTML as plain text, with what it quotes marked as plain text marks it: "> " before each line. */
export function htmlText(html: string): string {
  let quotes = 0;
  let text = "";
  for (const piece of UNSEEN.reduce(without, html).replace(/\s+/g, " ").split(/(<\/?blockquote\b[^<>]*>)/i)) {
    if (/^<\/?blockquote\b/i.test(piece)) {
      quotes = Math.max(0, quotes + (piece[1] === "/" ? -1 : 1));
      text += "\n";
      continue;
    }
    const lines = piece.replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^<>]*>/gi, "\n").replace(/<[^<>]*>/g, " ");
    text += quotes > 0 ? lines.replace(/^/gm, "> ") : lines;
  }
  return text
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
}

/** The line `from` or the first after it with something on it, and where the next starts. */
function nextLine(lines: readonly string[], from: number): { line: string; after: number } {
  let i = from;
  while (i < lines.length && !lines[i].trim()) i += 1;
  return { line: lines[i] ?? "", after: i + 1 };
}

const isQuoted = (line: string) => /^\s*>/.test(line);

/** Outlook's heading over the email it answers: From:, then Sent: or Date: within a few lines. */
function startsOutlookQuote(lines: readonly string[], at: number): boolean {
  if (!/^\s*\*?(From|Von|De|Da|Van)\s?:\*?\s*\S/i.test(lines[at])) return false;
  let next = nextLine(lines, at + 1);
  for (let i = 0; i < 3; i += 1) {
    if (/^\s*\*?(Sent|Date|Gesendet|Datum|Envoyé|Enviado|Fecha|Data|Inviato|Verzonden)\s?:/i.test(next.line)) return true;
    next = nextLine(lines, next.after);
  }
  return false;
}

/** The line before a quoted email: "On Tue, 5 Jan 2027 at 7:00 pm, Kome <…> wrote:", also in German, French, Spanish, Italian, Dutch and Portuguese. */
const WROTE_START = /^\s*(On|Am|Le|El|Il|Op|Em) .{5,200}$/;
const WROTE_END = /(wrote|schrieb.*|a écrit|escribió|ha scritto|schreef.*|escreveu)\s?:\s*$/i;

/** How many lines at `at` say that the email being answered follows; 0 for none. */
function quoteHeading(lines: readonly string[], at: number): number {
  const line = lines[at];
  if (/^\s*-{2,}\s*(original|forwarded|ursprüngliche|message d'origine|mensaje original)/i.test(line)) return 1;
  if (!WROTE_START.test(line)) return 0;
  if (WROTE_END.test(line)) return 1;
  // Or on two lines.
  const next = (lines[at + 1] ?? "").slice(0, 300);
  return !isQuoted(next) && WROTE_END.test(next) ? 2 : 0;
}

const tidy = (text: string) => text.replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*/g, "\n\n").trim().slice(0, MAX_MAIL_TEXT).toWellFormed();

/**
 * What the sender wrote themselves, above or below the email they're
 * answering. When that leaves nothing (or can't be told apart), all of it.
 */
export function ownWords(text: string): string {
  const own: string[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    if (isQuoted(lines[i])) continue;
    if (/^\s*_{20,}\s*$/.test(lines[i]) || startsOutlookQuote(lines, i)) break;
    const heading = quoteHeading(lines, i);
    if (heading > 0) {
      // Quoted line by line, their words can come after it. Otherwise the rest is the old email.
      if (!isQuoted(nextLine(lines, i + heading).line)) break;
      i += heading - 1;
      continue;
    }
    own.push(lines[i]);
  }
  return tidy(own.join("\n")) || tidy(text);
}
