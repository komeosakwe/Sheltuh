import { pgErrorCode } from "./db";
import type { Deps } from "./deps";
import { isPlainEmailAddress } from "./email-address";
import { reportOpsNotice } from "./monitoring";
import { SalesClaudeError, type FoundSale, type ReplyLabel, type SalesClaude } from "./sales-claude";
import { SalesMailError, type Mailbox, type MailSummary } from "./sales-mail";
import { salesEmailsReady } from "./sales-emails";
import { salesPipelineMissing } from "./sales-pipeline";
import { salesPrivacyMissing } from "./sales-privacy";

/**
 * Reading the linked mailboxes into the sales tracker (docs/architecture.md,
 * "Sales tracker: Gmail"). A run takes each mailbox in turn: logs emails to
 * and from people in the tracker, has Claude sort new replies, and looks
 * through sent mail for sales emails to people who aren't in it. Safe to run
 * twice or to be cut off: an email is logged once, by its Message-ID.
 */
export const SALES_MAIL_RUN = { budgetMs: 35_000, people: 60, replies: 12, found: 40 } as const;
/** How far back a person's emails, and our own sent mail, are read the first time. */
const FIRST_LOOK_DAYS = { person: 365, sent: 90 } as const;
const PEOPLE_PER_SEARCH = 15;
/** People searched for together were last read at most this far apart: one far behind doesn't have the others read again. */
const SAME_SEARCH_MS = 24 * 60 * 60_000;
/** The most emails read in one go. A search that finds more is split by date. */
const STRETCH = 100;
/** Not split any shorter than this: then the whole of it is read, however much. */
const SHORTEST_STRETCH_MS = 60_000;
const MAX_IN_SHORTEST = 2_000;
/** Emails Gmail can't give are passed over up to this many a stretch: more, and it's Gmail that's failing. */
const MAX_BAD = 3;
const RETRY_AFTER_MS = 500;
/** Who Gmail's own bounces are from. */
const BOUNCES_FROM = ["mailer-daemon@googlemail.com", "mailer-daemon@google.com"];
const PG_DEADLOCK = "40P01";
/** Gmail can be a little late listing an email. */
const OVERLAP_MS = 60 * 60_000;
/** The most Claude is asked in a run, for one mailbox: halving batches that fail adds up. */
const MAX_CLAUDE_CALLS = 60;
/** Sent emails in one question to Claude. */
const BATCH = 20;
/** Asked to tell Claude being down from emails it can't handle: there's nothing in it that could be at fault. */
const TEST_MAIL = { subject: "Hello", snippet: "Hello, just checking this works." };
/** For a reply that's the problem itself. Claude or Gmail being down doesn't count. */
const MAX_SORT_TRIES = 3;

/**
 * SQL: a mailbox whose last good check is over an hour old (or that never had
 * one since it was linked, and is failing). One waiting to be connected again
 * says so itself.
 */
export const STALE_MAILBOX = `(problem is distinct from 'reconnect' and (checked_at is not null or problem is not null)
  and coalesce(checked_at, connected_at) < now() - interval '1 hour')`;

/** SQL: Claude hasn't been able to sort a mailbox's emails for over an hour. */
export const SORTING_DOWN = `(problem is distinct from 'reconnect' and sorting_failed_since < now() - interval '1 hour')`;

/** SQL: every address an organiser gave us or signs in with, as private.email_key. Their mail can be about orders. */
const ORGANISER_KEYS = `select private.email_key(contact_email) as key from public.organisers
  union select private.email_key(u.email) from public.organisers o join auth.users u on u.id = o.owner_user_id where u.email is not null`;

/**
 * Whose replies (`p`) Claude may read: not someone won or with an account on
 * Sheltüh, who may be writing about their event, or who asked us to stop. Read
 * as JSON, the link to an account is null before 20261229000500_sales_pipeline.sql too.
 */
const mayBeRead = (others: boolean) => `p.stage <> 'won' and not p.do_not_contact and to_jsonb(p) ->> 'organiser_id' is null
  and not exists (select 1 from (${ORGANISER_KEYS}) o where o.key = private.email_key(p.email))
  ${others ? `and not exists (select 1 from private.sales_person_emails e join (${ORGANISER_KEYS}) o on o.key = private.email_key(e.email) where e.person_id = p.id)` : ""}`;

/**
 * SQL: every address of each person (`p`), sorted, without any at our own
 * domain ($2): their main one and, once 20261231000060_sales_named_emails.sql
 * is applied, their others. An email from or to any of them is theirs.
 */
const addressesOf = (others: boolean) => `array(select a from (select p.email as a where p.email <> ''
  ${others ? "union select e.email from private.sales_person_emails e where e.person_id = p.id" : ""}) x where a not like $2 order by a)`;

/**
 * SQL: account `u` is on the sales team now: an admin or the sales role with a
 * confirmed email, not banned, not deleted. The same as the board's team
 * (SALES_TEAM, ./handlers/sales-board.ts).
 */
const ON_TEAM = (u: string) => `(${u}.raw_app_meta_data ->> 'role' in ('admin', 'sales') and ${u}.email is not null and ${u}.email_confirmed_at is not null
  and (${u}.banned_until is null or ${u}.banned_until <= now()) and ${u}.deleted_at is null)`;

/**
 * SQL: whether person `p` is searched for in mailbox `box` (a parameter). Only
 * by who added them: someone a mailbox's linker added, or, in a mailbox an
 * admin linked, someone an admin added. Both are who they are now, so a
 * person added by someone no longer on the team is read nowhere, and nothing
 * in a mailbox whose linker isn't on it any more. A sales account can't have
 * an admin's mailbox read for an address of its choosing: an address on
 * someone else's person is an admin's to give (./handlers/sales-emails.ts).
 */
export const searchedIn = (box: string) => `exists (select 1 from private.sales_mailboxes b
  join auth.users l on l.id = b.connected_by join auth.users c on c.id = p.created_by
  where b.id = ${box} and ${ON_TEAM("l")} and ${ON_TEAM("c")}
    and (c.id = l.id or (l.raw_app_meta_data ->> 'role' = 'admin' and c.raw_app_meta_data ->> 'role' = 'admin')))`;

/** How a sorted reply starts in the history. */
const LABEL_WORDS: Record<ReplyLabel, string> = {
  interested: "Interested",
  question: "Has a question",
  meeting: "Wants to meet",
  later: "Not now",
  no: "Not interested",
  stop: "Asked for no more emails",
  automatic: "Automatic reply",
  other: "",
};

export interface SalesMailRun {
  mailboxes: number;
  logged: number;
  sorted: number;
  found: number;
  failed: number;
}

/** The site's own domain: only its mailboxes can be linked, and nobody in it is a sales contact. */
export const ownDomain = (siteUrl: string) => new URL(siteUrl).hostname.replace(/^www\./, "");

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1);
const seconds = (at: Date | number) => Math.floor(Number(at) / 1000);

/** Works through `items`. The first error stops it, and is thrown once nothing is still running. */
async function eachOf<T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const errors: unknown[] = [];
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined && errors.length === 0; item = queue.shift()) {
      await work(item).catch((err: unknown) => void errors.push(err));
    }
  }));
  if (errors.length > 0) throw errors[0];
}

/** Whether Gmail failing to give one email may be about that email, not the mailbox or the connection. */
const isAboutOneEmail = (err: unknown) =>
  !(err instanceof SalesMailError) || (!err.revoked && err.reason !== "network" && !/^http_(401|403|429)$/.test(err.reason));

/** One email from Gmail, asked for twice when it fails. */
async function twice<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (!isAboutOneEmail(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    return read();
  }
}

/** Fixed words for an error: never anything from an email. */
const reasonOf = (err: unknown) =>
  err instanceof SalesMailError || err instanceof SalesClaudeError ? err.reason : err instanceof Error ? err.name : "unknown error";

interface Box {
  id: string;
  email: string;
  token: string;
  checked_at: Date | null;
  searched_at: Date | null;
  sorting_failed_since: Date | null;
  connected_at: Date;
}

/** Runs over every linked mailbox, the one that has waited longest first. Does nothing while the link is off, or its migration isn't applied. */
export async function runSalesMail(deps: Deps): Promise<SalesMailRun> {
  const run: SalesMailRun = { mailboxes: 0, logged: 0, sorted: 0, found: 0, failed: 0 };
  try {
    await readMailboxes(deps, run);
  } catch (err) {
    if (!(await salesPrivacyMissing(deps.db, err))) throw err;
  }
  return run;
}

async function readMailboxes(deps: Deps, run: SalesMailRun): Promise<void> {
  const mail = deps.salesMail();
  if (!mail) return;
  const stopAt = Date.now() + SALES_MAIL_RUN.budgetMs;
  // leased_until is when each was last let go: checked_at would keep one that never finishes at the front.
  // Not one whose linker has left the team: nothing in it is read until it's linked again.
  const boxes = await deps.db.query<{ id: string }>(
    `select b.id from private.sales_mailboxes b join auth.users l on l.id = b.connected_by
      where b.problem is distinct from 'reconnect' and ${ON_TEAM("l")}
      order by b.leased_until nulls first, b.checked_at nulls first`,
  );
  for (const { id } of boxes) {
    if (Date.now() >= stopAt) break;
    const [box] = await deps.db.query<Box>(
      `update private.sales_mailboxes b set leased_until = now() + interval '3 minutes'
        where id = $1 and (leased_until is null or leased_until <= now())
          and exists (select 1 from auth.users l where l.id = b.connected_by and ${ON_TEAM("l")})
       returning id, email, refresh_token_encrypted as token, checked_at, searched_at, sorting_failed_since, connected_at`,
      [id],
    );
    if (!box) continue;
    run.mailboxes += 1;
    let problem: "reconnect" | "failed" | null = null;
    let finished = false;
    let sorting: "ok" | "down" | null = null;
    const startedAt = new Date();
    try {
      // The site's own emails would be read as sales. Linking it again says why it can't be.
      if (deps.siteAddresses().includes(box.email)) throw new SalesMailError("site_mailbox", true);
      const mailbox = await mail.open(box.email, box.token);
      const reader = new MailboxReader(deps, mailbox, box, stopAt, startedAt, run, await salesEmailsReady(deps.db));
      const everyone = await reader.logPeople();
      finished = (await reader.logBounces()) && everyone;
      await reader.sortReplies();
      await reader.findSales();
      sorting = reader.sorting;
      // The emails were read, so the mailbox isn't the problem.
      if (sorting === "down") run.failed += 1;
    } catch (err) {
      problem = err instanceof SalesMailError && err.revoked ? "reconnect" : "failed";
      run.failed += 1;
      // Never the address or anything from an email.
      console.error("Sales mailbox not fully read:", reasonOf(err));
    }
    // Checked only once everything up to now was read: what's left is then read from the same place.
    // The token is compared: a mailbox linked again meanwhile isn't marked broken.
    const [ours] = await deps.db.query<{ id: string }>(
      `update private.sales_mailboxes set leased_until = now(), problem = $2, checked_at = coalesce($3::timestamptz, checked_at),
              sorting_failed_since = case $5::text when 'ok' then null when 'down' then coalesce(sorting_failed_since, now()) else sorting_failed_since end
        where id = $1 and refresh_token_encrypted = $4 returning id`,
      [box.id, problem, finished && problem === null ? startedAt.toISOString() : null, box.token, sorting],
    );
    // Once: it isn't read again until it's linked again.
    if (ours && problem === "reconnect") await reportOpsNotice("sales-mailbox-reconnect", "A sales mailbox has to be connected again", deps.defer);
  }
}

interface Person {
  id: string;
  /** Every address they have, sorted. */
  addresses: string[];
  /** The addresses as one: what was read is kept against it, so one more is read from the start. */
  key: string;
  since: Date | null;
}

class MailboxReader {
  /** Claude couldn't be asked: it isn't again this run, and nothing counts against an email. */
  private claudeDown = false;
  private claudeAnswered = false;
  private claudeCalls = 0;
  /** Read this run: one email can be to several people. */
  private readonly summaries = new Map<string, MailSummary | null>();
  /** When this mailbox first wrote to an address, as far as is known, and the addresses Gmail was asked about. */
  private readonly wroteAt = new Map<string, number>();
  private readonly askedAbout = new Set<string>();
  private readonly site: readonly string[];
  /** This mailbox also sends the site's emails (SMTP_USER). */
  private readonly sendsForSite: boolean;

  constructor(
    private readonly deps: Deps,
    private readonly mailbox: Mailbox,
    private readonly box: Box,
    private readonly stopAt: number,
    private readonly startedAt: Date,
    private readonly run: SalesMailRun,
    /** Whether people can have other addresses yet. */
    private readonly others: boolean,
  ) {
    this.site = deps.siteAddresses();
    this.sendsForSite = deps.smtpLogin() === box.email;
  }

  private get outOfTime() {
    return Date.now() >= this.stopAt;
  }

  /** How Claude's part went; null when time ran out before it was asked anything. */
  get sorting(): "ok" | "down" | null {
    if (this.claudeDown) return "down";
    return this.claudeAnswered || !this.outOfTime ? "ok" : null;
  }

  /** The emails with these ids, oldest first. Null when time ran out: nothing may count as read. */
  private async read(ids: readonly string[]): Promise<MailSummary[] | null> {
    const mails: MailSummary[] = [];
    const bad: unknown[] = [];
    let whole = true;
    await eachOf(ids, 6, async (id) => {
      if (this.outOfTime) {
        whole = false;
        return;
      }
      try {
        const summary = this.summaries.has(id) ? this.summaries.get(id) : await twice(() => this.mailbox.summary(id));
        this.summaries.set(id, summary ?? null);
        if (summary) mails.push(summary);
      } catch (err) {
        if (!isAboutOneEmail(err)) throw err;
        bad.push(err);
      }
    });
    if (bad.length > MAX_BAD || (bad.length > 1 && bad.length === ids.length)) throw bad[0];
    if (bad.length > 0) console.error(`Sales emails passed over: ${bad.length}`);
    mails.sort((a, b) => Number(a.at) - Number(b.at));
    return whole ? mails : null;
  }

  /**
   * Hands over what a search finds since `since`, the oldest first, in
   * stretches of time short enough to finish. `each` gets a stretch's emails
   * and where it ends, for a caller that keeps its place. False when it
   * stopped before now: time ran out, or `each` said to.
   */
  private async readSince(
    query: string,
    since: number,
    each: (mails: MailSummary[], upTo: Date) => Promise<boolean>,
  ): Promise<boolean> {
    const end = Number(this.startedAt);
    let from = since;
    let length = end - from;
    while (!this.outOfTime) {
      const to = from + length < end ? from + length : null;
      const shortest = length <= SHORTEST_STRETCH_MS;
      // The second it ends in is in both stretches: an email is only logged once.
      const dates = `after:${seconds(from)}${to === null ? "" : ` before:${seconds(to) + 1}`}`;
      const ids = await this.mailbox.search(`${query} ${dates}`, shortest ? MAX_IN_SHORTEST : STRETCH + 1);
      if (ids.length > STRETCH && !shortest) {
        length = Math.max(SHORTEST_STRETCH_MS, Math.floor(length / 2));
        continue;
      }
      const mails = await this.read(ids);
      if (!mails || !(await each(mails, new Date(to ?? end)))) return false;
      if (to === null) return true;
      from = to;
      length = Math.min(end - to, length * 2);
    }
    return false;
  }

  /** Tickets, orders and support: from one of the site's own addresses, or written to one and not to this mailbox. */
  private isSiteMail(mail: MailSummary): boolean {
    if (this.site.includes(mail.from)) return true;
    return !mail.sent && !mail.to.includes(this.box.email) && mail.to.some((address) => this.site.includes(address));
  }

  /**
   * An email someone here wrote, rather than the site. In the mailbox the site
   * sends through, only one written in Gmail itself: the site's older emails
   * have no mark, and Gmail can put the mailbox's own address in their From.
   */
  private isOurs(mail: MailSummary): boolean {
    return mail.sent && !mail.automatic && !this.isSiteMail(mail) && (mail.typed || !this.sendsForSite);
  }

  /**
   * Whether this mailbox wrote to them before this email. Someone it never
   * wrote to isn't its sales contact, whoever put them in the tracker. Null
   * when time ran out. Asked of Gmail once each: what was sent after that is
   * in the emails being read, oldest first.
   */
  /** The same for any of one person's addresses: an answer from their manager to our email to their CEO counts. */
  private async wroteAnyBefore(addresses: readonly string[], at: Date): Promise<boolean | null> {
    for (const address of addresses) {
      const wrote = await this.wroteBefore(address, at);
      if (wrote !== false) return wrote;
    }
    return false;
  }

  private async wroteBefore(address: string, at: Date): Promise<boolean | null> {
    const known = () => (this.wroteAt.get(address) ?? Infinity) < Number(at);
    if (known() || this.askedAbout.has(address)) return known();
    const ids = await this.mailbox.search(`in:sent {to:"${address}" cc:"${address}" bcc:"${address}"} before:${seconds(at) + 1}`, 20);
    const mails = await this.read(ids);
    if (!mails) return null;
    this.askedAbout.add(address);
    for (const mail of mails) if (this.isOurs(mail) && mail.to.includes(address)) this.noteWrote(address, mail.at);
    return known();
  }

  private noteWrote(address: string, at: Date) {
    this.wroteAt.set(address, Math.min(this.wroteAt.get(address) ?? Infinity, Number(at)));
  }

  private async log(personId: string, kind: "email" | "reply" | "auto" | "bounce", mail: MailSummary) {
    const [row] = await this.deps.db.query<{ added: boolean }>(
      `select private.log_sales_mail($1, $2, $3, $4, $5, $6) as added`,
      [personId, kind, mail.key, this.box.id, mail.id, mail.at.toISOString()],
    );
    if (row?.added) {
      this.run.logged += 1;
      return;
    }
    // Logged from a mailbox that was since disconnected: a reply still waiting can be read here.
    await this.deps.db.query(
      `update private.sales_log set mailbox_id = $3, gmail_id = $4
        where person_id = $1 and mail_key = $2 and mailbox_id is null and unsorted`,
      [personId, mail.key, this.box.id, mail.id],
    );
  }

  /** Emails to and from the people in the tracker this mailbox is searched for (searchedIn). False when some are left to read. */
  async logPeople(): Promise<boolean> {
    const own = `%@${ownDomain(this.deps.siteUrl())}`;
    const found = await this.deps.db.query<Person>(
      `with a as (select p.id, ${addressesOf(this.others)} as addresses from private.sales_people p where ${searchedIn("$1")})
       select a.id, a.addresses, array_to_string(a.addresses, ' ') as key,
              case when c.email = array_to_string(a.addresses, ' ') then c.checked_at end as since
         from a
         left join private.sales_mail_checks c on c.person_id = a.id and c.mailbox_id = $1
        where cardinality(a.addresses) > 0
        order by since nulls first limit $3`,
      [this.box.id, own, SALES_MAIL_RUN.people + 1],
    );
    const people = found.slice(0, SALES_MAIL_RUN.people);
    // The rest take their turn next run. Only someone never read yet means there's more to do.
    const everyone = found.length === people.length || found[people.length].since !== null;
    // Someone new is read on their own, a year back; the others together, since the last time.
    const groups: Person[][] = [];
    for (const person of people) {
      const group = groups.at(-1);
      const first = group?.[0].since;
      const addresses = group ? group.reduce((n, other) => n + other.addresses.length, 0) : 0;
      if (group && first && person.since && addresses + person.addresses.length <= PEOPLE_PER_SEARCH && Number(person.since) - Number(first) <= SAME_SEARCH_MS) group.push(person);
      else groups.push([person]);
    }
    for (const group of groups) {
      const [{ since }] = group;
      const who = group.flatMap((p) => p.addresses.map((address) => `from:"${address}" to:"${address}" cc:"${address}" bcc:"${address}"`)).join(" ");
      const whole = await this.readSince(
        `{${who}} -in:chats`,
        since ? Number(since) - OVERLAP_MS : Date.now() - FIRST_LOOK_DAYS.person * 86_400_000,
        // Also the ones logged already: an email logged for one person can be missing for another.
        async (mails, upTo) => {
          if (!(await this.logGroup(group, mails))) return false;
          await this.saveChecks(group, upTo);
          return true;
        },
      );
      if (!whole) return false;
    }
    return everyone;
  }

  /** False when time ran out. */
  private async logGroup(group: readonly Person[], mails: readonly MailSummary[]): Promise<boolean> {
    const byEmail = new Map(group.flatMap((p) => p.addresses.map((address) => [address, p] as const)));
    for (const mail of mails) {
      if (this.isOurs(mail)) {
        for (const address of mail.to) {
          const person = byEmail.get(address);
          if (!person) continue;
          this.noteWrote(address, mail.at);
          // To two of one person's addresses is one email: logged once (private.log_sales_mail).
          await this.log(person.id, "email", mail);
        }
      } else if (!mail.sent && !this.isSiteMail(mail)) {
        const person = byEmail.get(mail.from);
        const wrote = person && (await this.wroteAnyBefore(person.addresses, mail.at));
        if (wrote === null) return false;
        if (person && wrote) await this.log(person.id, mail.automatic ? "auto" : "reply", mail);
      }
    }
    return true;
  }

  /** These people's emails are read up to here. Never moves someone back, unless their addresses changed. */
  private async saveChecks(group: readonly Person[], upTo: Date) {
    await this.deps.db.query(
      `with a as (select p.id, array_to_string(${addressesOf(this.others)}, ' ') as key from private.sales_people p where p.id = any($3::uuid[]))
       insert into private.sales_mail_checks as c (mailbox_id, person_id, email, checked_at)
       select $1, a.id, a.key, $5 from a
         join unnest($3::uuid[], $4::text[]) as g(id, key) on g.id = a.id and g.key = a.key
       on conflict (mailbox_id, person_id) do update set email = excluded.email,
         checked_at = case when c.email = excluded.email then greatest(c.checked_at, excluded.checked_at) else excluded.checked_at end`,
      [this.box.id, `%@${ownDomain(this.deps.siteUrl())}`, group.map((p) => p.id), group.map((p) => p.key), upTo.toISOString()],
    );
  }

  /** Our emails that didn't arrive, to people this mailbox is searched for. False when some are left to read. */
  async logBounces(): Promise<boolean> {
    const since = (this.box.checked_at ? Number(this.box.checked_at) : Date.now() - 30 * 86_400_000) - OVERLAP_MS;
    return this.readSince("from:mailer-daemon", since, async (mails) => {
      for (const mail of mails) {
        if (mail.sent || !BOUNCES_FROM.includes(mail.from) || mail.failed.length === 0) continue;
        const people = await this.deps.db.query<{ id: string; email: string }>(
          `select p.id, p.email from private.sales_people p where p.email <> '' and p.email = any($1::text[]) and ${searchedIn("$2")}
           ${this.others ? `union select e.person_id, e.email from private.sales_person_emails e join private.sales_people p on p.id = e.person_id
                              where e.email = any($1::text[]) and ${searchedIn("$2")}` : ""}`,
          [mail.failed, this.box.id],
        );
        for (const person of people) {
          // Of something we wrote them: the site's emails can bounce here too.
          const wrote = await this.wroteBefore(person.email, mail.at);
          if (wrote === null) return false;
          if (wrote) await this.log(person.id, "bounce", mail);
        }
      }
      return true;
    });
  }

  private stopClaude(err: unknown) {
    if (!this.claudeDown) console.error("Claude couldn't sort sales emails:", reasonOf(err));
    this.claudeDown = true;
  }

  /** Whether Claude is answering at all right now. Asked only after it failed on an email: if it isn't, that wasn't the email's doing. */
  private async claudeWorks(claude: SalesClaude): Promise<boolean> {
    this.claudeCalls += 1;
    try {
      await claude.findSales([TEST_MAIL]);
      this.claudeAnswered = true;
      return true;
    } catch (err) {
      this.stopClaude(err);
      return false;
    }
  }

  async sortReplies() {
    const claude = this.deps.salesClaude();
    if (!claude) return;
    // Every address of theirs, at our own domain too ($2 matches none).
    const entries = await this.deps.db.query<{ id: string; gmail_id: string; addresses: string[] }>(
      `select l.id, l.gmail_id, ${addressesOf(this.others)} as addresses from private.sales_log l join private.sales_people p on p.id = l.person_id
        where l.unsorted and not l.removed and l.mailbox_id = $1 and l.sort_tries < ${MAX_SORT_TRIES}
          and ${mayBeRead(this.others)} and ${searchedIn("$1")}
        order by l.created_at desc limit $3`,
      [this.box.id, "", SALES_MAIL_RUN.replies],
    );
    const unsure: { id: string; err: unknown }[] = [];
    const giveTryBack = (id: string) => this.deps.db.query(`update private.sales_log set sort_tries = greatest(sort_tries - 1, 0) where id = $1`, [id]);
    await eachOf(entries, 4, async (entry) => {
      if (this.outOfTime || this.claudeDown) return;
      let answer: { label: ReplyLabel; summary: string } = { label: "other", summary: "" };
      let from = "";
      // Counted before it's opened: one that stops the whole run is given up on too. And only if it may still be read.
      const mayRead = await this.deps.db.query(
        `update private.sales_log l set sort_tries = l.sort_tries + 1 from private.sales_people p
          where l.id = $1 and l.unsorted and not l.removed and p.id = l.person_id and ${mayBeRead(this.others)} and ${searchedIn("$2")} returning l.id`,
        [entry.id, this.box.id],
      );
      if (mayRead.length === 0) return;
      try {
        // From an address that isn't theirs any more: whose it is now wasn't looked up, so it stays closed.
        const mail = this.summaries.get(entry.gmail_id) ?? (await twice(() => this.mailbox.summary(entry.gmail_id)));
        if (mail && !entry.addresses.includes(mail.from)) return;
        if (mail) from = mail.from;
        const text = mail && (await twice(() => this.mailbox.text(entry.gmail_id)));
        if (text) {
          this.claudeCalls += 1;
          answer = await claude.sortReply(text);
          this.claudeAnswered = true;
        }
      } catch (err) {
        if (err instanceof SalesMailError) {
          if (isAboutOneEmail(err)) {
            console.error("Sales reply not sorted:", reasonOf(err));
            return;
          }
          await giveTryBack(entry.id);
          throw err;
        }
        if (err instanceof SalesClaudeError && err.kind === "unavailable") {
          await giveTryBack(entry.id);
          this.stopClaude(err);
        } else unsure.push({ id: entry.id, err });
        return;
      }
      // The address that asked: whichever of theirs it was.
      if (answer.label === "stop" && from) await this.stopAddress(from);
      const [row] = await this.deps.db.query<{ sorted: boolean }>(`select private.sort_sales_reply($1, $2, $3) as sorted`, [
        entry.id,
        answer.label,
        [LABEL_WORDS[answer.label], answer.summary].filter(Boolean).join(": "),
      ]);
      if (row?.sorted) this.run.sorted += 1;
    });
    // The try counts only if Claude is answering: then it was the reply.
    if (unsure.length === 0) return;
    const counts = !this.claudeDown && (await this.claudeWorks(claude));
    for (const { id, err } of unsure) {
      if (counts) console.error("Sales reply not sorted:", reasonOf(err));
      else await giveTryBack(id);
    }
  }

  /**
   * Remembers who wrote it, before their person is marked: they may have been
   * given another address, or deleted, while Claude was reading. Tried once
   * more when it and an offer of the address being accepted waited for each
   * other: by then that's saved.
   */
  private async stopAddress(address: string) {
    const stop = () => this.deps.db.query(`select private.stop_sales_address($1)`, [address]);
    try {
      await stop().catch((err: unknown) => {
        if (pgErrorCode(err) !== PG_DEADLOCK) throw err;
        return stop();
      });
    } catch (err) {
      // Without that migration only the person is marked, as before it.
      if (!(await salesPipelineMissing(this.deps.db, err))) throw err;
    }
  }

  /** Sent mail to one person who isn't in the tracker, isn't a member or a buyer, and hasn't been looked at. */
  async findSales() {
    const claude = this.deps.salesClaude();
    if (!claude || this.claudeDown) return;
    const [searched, linked] = [this.box.searched_at && Number(this.box.searched_at), Number(this.box.connected_at)];
    let since = searched ? searched - OVERLAP_MS : Date.now() - FIRST_LOOK_DAYS.sent * 86_400_000;
    // Its sent mail from before it was linked is mostly the site's. Linking it again doesn't skip what was sent in between.
    if (this.sendsForSite) since = Math.max(since, searched ? Math.min(searched, linked) : linked);
    let left: number = SALES_MAIL_RUN.found;
    // One at a time after a run Claude failed in: a batch that takes it too long can't then use up every run.
    const size = this.box.sorting_failed_since ? 1 : BATCH;
    await this.readSince("in:sent -in:chats", since, async (mails, upTo) => {
      const waiting = await this.newAddresses(mails);
      const batch = waiting.slice(0, left);
      left -= batch.length;
      for (let i = 0; i < batch.length; i += size) {
        if (!(await this.askAndSave(claude, batch.slice(i, i + size)))) return false;
      }
      if (waiting.length > batch.length) return false;
      await this.deps.db.query(`update private.sales_mailboxes set searched_at = $2 where id = $1`, [this.box.id, upTo.toISOString()]);
      return true;
    });
  }

  /** The addresses these went to that Claude should look at, each with the first email to it: that says best what it was about. */
  private async newAddresses(mails: readonly MailSummary[]): Promise<[string, MailSummary][]> {
    const own = ownDomain(this.deps.siteUrl());
    const first = new Map<string, MailSummary>();
    for (const mail of mails) {
      const [address, ...others] = mail.to.filter((to) => domainOf(to) !== own);
      // An answer is to someone who wrote first: support, a supplier, a friend.
      if (!this.isOurs(mail) || mail.answer || !address || others.length > 0 || !isPlainEmailAddress(address)) continue;
      if (!first.has(address)) first.set(address, mail);
    }
    if (first.size === 0) return [];
    const skip = await this.deps.db.query<{ address: string }>(
      `with e as (select email, private.email_key(email) as key from unnest($1::text[]) as e(email))
       select e.email as address from e
        where e.key in (select private.email_key(email) from private.sales_people where email <> ''
          ${this.others ? "union select private.email_key(email) from private.sales_person_emails" : ""} union ${ORGANISER_KEYS})
       union select lower(email) from auth.users where lower(email) = any($1::text[])
       union select lower(buyer_email) from public.orders where lower(buyer_email) = any($1::text[])
       union select e.email from e join private.sales_found f on f.address_hash = private.sales_address_hash(e.email)`,
      [[...first.keys()]],
    );
    for (const { address } of skip) first.delete(address);
    return [...first];
  }

  /** Has Claude look at these and keeps its answers. False when some are to be asked about again another time. */
  private async askAndSave(claude: SalesClaude, batch: readonly [string, MailSummary][]): Promise<boolean> {
    const answers: { address: string; mail: MailSummary; sale: FoundSale | null }[] = [];
    const failed: { address: string; mail: MailSummary; sale: null }[] = [];
    let whole = true;
    let lastError: unknown;
    let tested = false;
    // A batch that fails is halved until the email behind it is on its own.
    const ask = async (part: readonly [string, MailSummary][], again: boolean): Promise<void> => {
      if (this.outOfTime || this.claudeDown || this.claudeCalls >= MAX_CLAUDE_CALLS) {
        whole = false;
        return;
      }
      this.claudeCalls += 1;
      try {
        const sales = await claude.findSales(part.map(([, mail]) => ({ subject: mail.subject, snippet: mail.snippet })));
        this.claudeAnswered = true;
        part.forEach(([address, mail], n) => answers.push({ address, mail, sale: sales[n] }));
        return;
      } catch (err) {
        lastError = err;
      }
      const kind = lastError instanceof SalesClaudeError ? lastError.kind : null;
      if (kind === "unavailable") {
        whole = false;
        this.stopClaude(lastError);
      } else if (part.length > 1) {
        // Before asking about each half, and each half of those: is it any use? A timeout has used enough time already.
        if (!tested && kind !== "timeout") {
          tested = true;
          await this.claudeWorks(claude);
        }
        const half = Math.ceil(part.length / 2);
        await ask(part.slice(0, half), false);
        await ask(part.slice(half), false);
      } else if (again && kind !== "timeout") {
        await ask(part, false);
      } else {
        failed.push({ address: part[0][0], mail: part[0][1], sale: null });
      }
    };
    await ask(batch, true);
    // Left out for good only if Claude is still answering after they failed: its credit can run out half way.
    const giveUp = failed.length > 0 && !this.claudeDown && (await this.claudeWorks(claude));
    if (giveUp) console.error(`Sent emails Claude couldn't sort: ${failed.length}`);
    const done = giveUp ? [...answers, ...failed] : answers;
    if (done.length > 0) await this.saveFound(done);
    // Nothing came of a batch that failed: the next run asks in smaller ones.
    else if (lastError) this.stopClaude(lastError);
    return whole && done.length === batch.length;
  }

  /** Only a sale keeps its address; the rest are a hash, so they aren't looked at again. */
  private async saveFound(answers: readonly { address: string; mail: MailSummary; sale: FoundSale | null }[]) {
    const rows = answers.map(({ address, mail, sale }) => ({
      address,
      state: sale ? "offered" : "done",
      email: sale ? address : "",
      name: sale ? mail.toName : "",
      org: sale?.org ?? "",
      track: sale?.track ?? null,
      summary: sale?.summary ?? "",
    }));
    const save = (found: typeof rows) => this.deps.db.query(
      `insert into private.sales_found (address_hash, state, email, name, org, track, summary, mailbox_id)
       select private.sales_address_hash(r.address), r.state, r.email, r.name, r.org, r.track, r.summary, case when r.state = 'offered' then $2::uuid end
         from jsonb_to_recordset($1::text::jsonb) as r(address text, state text, email text, name text, org text, track text, summary text)
       on conflict (address_hash) do nothing`,
      [JSON.stringify(found), this.box.id],
    );
    try {
      await save(rows);
    } catch (err) {
      if (!(await salesPipelineMissing(this.deps.db, err))) throw err;
      // No venues before that migration: they were sponsors.
      await save(rows.map((row) => (row.track === "venue" ? { ...row, track: "sponsor" } : row)));
    }
    this.run.found += rows.filter((row) => row.state === "offered").length;
  }
}
