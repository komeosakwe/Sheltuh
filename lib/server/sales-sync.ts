import type { SalesTrack } from "@/lib/sales";
import type { Deps } from "./deps";
import { isPlainEmailAddress } from "./email-address";
import type { ReplyLabel } from "./sales-claude";
import { SalesMailError, type Mailbox, type MailSummary, type SalesMail } from "./sales-mail";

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
const MAX_FOUND_PER_SEARCH = 200;
/** Gmail can be a little late listing an email. */
const OVERLAP_MS = 60 * 60_000;
const MAX_SORT_TRIES = 3;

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

async function eachOf<T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

/** Runs over every linked mailbox, the longest unchecked first. Does nothing while the link is off. */
export async function runSalesMail(deps: Deps): Promise<SalesMailRun> {
  const run: SalesMailRun = { mailboxes: 0, logged: 0, sorted: 0, found: 0, failed: 0 };
  const mail = deps.salesMail();
  if (!mail) return run;
  const stopAt = Date.now() + SALES_MAIL_RUN.budgetMs;
  const boxes = await deps.db.query<{ id: string }>(
    `select id from private.sales_mailboxes where problem is distinct from 'reconnect' order by checked_at nulls first`,
  );
  for (const { id } of boxes) {
    if (Date.now() >= stopAt) break;
    const [box] = await deps.db.query<{ id: string; email: string; token: string; checked_at: Date | null; searched_at: Date | null }>(
      `update private.sales_mailboxes set leased_until = now() + interval '3 minutes'
        where id = $1 and (leased_until is null or leased_until < now())
       returning id, email, refresh_token_encrypted as token, checked_at, searched_at`,
      [id],
    );
    if (!box) continue;
    run.mailboxes += 1;
    let problem: "reconnect" | "failed" | null = null;
    const startedAt = new Date();
    try {
      const mailbox = await mail.open(box.email, box.token);
      const reader = new MailboxReader(deps, mail, mailbox, box, stopAt, startedAt, run);
      await reader.logPeople();
      await reader.logBounces();
      await reader.sortReplies();
      await reader.findSales();
    } catch (err) {
      problem = err instanceof SalesMailError && err.revoked ? "reconnect" : "failed";
      run.failed += 1;
      // Never the address or anything from an email.
      console.error("Sales mailbox not fully read:", err instanceof SalesMailError ? err.reason : err instanceof Error ? err.name : "unknown error");
    }
    // The token is compared: a mailbox linked again meanwhile isn't marked broken.
    await deps.db.query(
      `update private.sales_mailboxes
          set leased_until = null, problem = $2, checked_at = case when $2::text is null then $3::timestamptz else checked_at end
        where id = $1 and refresh_token_encrypted = $4`,
      [box.id, problem, startedAt.toISOString(), box.token],
    );
  }
  return run;
}

interface Person {
  id: string;
  email: string;
  since: Date | null;
}

class MailboxReader {
  constructor(
    private readonly deps: Deps,
    private readonly mail: SalesMail,
    private readonly mailbox: Mailbox,
    private readonly box: { id: string; email: string; checked_at: Date | null; searched_at: Date | null },
    private readonly stopAt: number,
    private readonly startedAt: Date,
    private readonly run: SalesMailRun,
  ) {}

  private get outOfTime() {
    return Date.now() >= this.stopAt;
  }

  /** The emails a search finds that aren't logged yet, oldest first. Null when time ran out: nothing may count as read. */
  private async read(query: string, max: number): Promise<MailSummary[] | null> {
    const ids = await this.mailbox.search(query, max);
    if (ids.length === 0) return [];
    const known = await this.deps.db.query<{ gmail_id: string }>(
      `select gmail_id from private.sales_log where mailbox_id = $1 and gmail_id = any($2::text[])`,
      [this.box.id, ids],
    );
    const seen = new Set(known.map((row) => row.gmail_id));
    const mails: MailSummary[] = [];
    let whole = true;
    await eachOf(ids.filter((id) => !seen.has(id)), 6, async (id) => {
      if (this.outOfTime) {
        whole = false;
        return;
      }
      const summary = await this.mailbox.summary(id);
      if (summary) mails.push(summary);
    });
    mails.sort((a, b) => Number(a.at) - Number(b.at));
    return whole ? mails : null;
  }

  private async log(personId: string, kind: "email" | "reply" | "auto" | "bounce", mail: MailSummary) {
    const [row] = await this.deps.db.query<{ added: boolean }>(
      `select private.log_sales_mail($1, $2, $3, $4, $5, $6) as added`,
      [personId, kind, mail.key, this.box.id, mail.id, mail.at.toISOString()],
    );
    if (row?.added) this.run.logged += 1;
  }

  async logPeople() {
    const own = `%@${ownDomain(this.deps.siteUrl())}`;
    const people = await this.deps.db.query<Person>(
      `select p.id, p.email, case when c.email = p.email then c.checked_at end as since
         from private.sales_people p
         left join private.sales_mail_checks c on c.person_id = p.id and c.mailbox_id = $1
        where p.email <> '' and p.email not like $2
        order by since nulls first limit $3`,
      [this.box.id, own, SALES_MAIL_RUN.people],
    );
    // Someone new is read on their own, a year back; the others together, since the last time.
    const groups: Person[][] = people.filter((p) => !p.since).map((p) => [p]);
    const known = people.filter((p) => p.since);
    for (let i = 0; i < known.length; i += PEOPLE_PER_SEARCH) groups.push(known.slice(i, i + PEOPLE_PER_SEARCH));
    for (const group of groups) {
      if (this.outOfTime) return;
      const since = group[0].since ? Math.min(...group.map((p) => Number(p.since))) - OVERLAP_MS : Date.now() - FIRST_LOOK_DAYS.person * 86_400_000;
      const who = group.map((p) => `from:"${p.email}" to:"${p.email}" cc:"${p.email}" bcc:"${p.email}"`).join(" ");
      const mails = await this.read(`{${who}} after:${seconds(since)} -in:chats`, MAX_FOUND_PER_SEARCH);
      if (!mails) return;
      const byEmail = new Map(group.map((p) => [p.email, p]));
      for (const mail of mails) {
        if (mail.sent) {
          if (mail.automatic) continue;
          for (const address of mail.to) {
            const person = byEmail.get(address);
            if (person) await this.log(person.id, "email", mail);
          }
        } else {
          const person = byEmail.get(mail.from);
          if (person) await this.log(person.id, mail.automatic ? "auto" : "reply", mail);
        }
      }
      await this.deps.db.query(
        `insert into private.sales_mail_checks (mailbox_id, person_id, email, checked_at)
         select $1, p.id, p.email, $4 from private.sales_people p
           join unnest($2::uuid[], $3::text[]) as g(id, email) on g.id = p.id and g.email = p.email
         on conflict (mailbox_id, person_id) do update set email = excluded.email, checked_at = excluded.checked_at`,
        [this.box.id, group.map((p) => p.id), group.map((p) => p.email), this.startedAt.toISOString()],
      );
    }
  }

  async logBounces() {
    if (this.outOfTime) return;
    const since = (this.box.checked_at ? Number(this.box.checked_at) : Date.now() - 30 * 86_400_000) - OVERLAP_MS;
    const mails = (await this.read(`from:mailer-daemon after:${seconds(since)}`, 100)) ?? [];
    for (const mail of mails) {
      if (mail.sent || mail.failed.length === 0) continue;
      const people = await this.deps.db.query<{ id: string }>(
        `select id from private.sales_people where email <> '' and email = any($1::text[])`,
        [mail.failed],
      );
      for (const person of people) await this.log(person.id, "bounce", mail);
    }
  }

  async sortReplies() {
    const claude = this.deps.salesClaude();
    if (!claude) return;
    const entries = await this.deps.db.query<{ id: string; gmail_id: string }>(
      `select id, gmail_id from private.sales_log
        where unsorted and not removed and mailbox_id = $1 and sort_tries < ${MAX_SORT_TRIES}
        order by created_at desc limit $2`,
      [this.box.id, SALES_MAIL_RUN.replies],
    );
    await eachOf(entries, 4, async (entry) => {
      if (this.outOfTime) return;
      const text = await this.mailbox.text(entry.gmail_id);
      let answer: { label: ReplyLabel; summary: string } = { label: "other", summary: "" };
      if (text) {
        // Counted first, so a reply that always fails is given up on.
        await this.deps.db.query(`update private.sales_log set sort_tries = sort_tries + 1 where id = $1`, [entry.id]);
        try {
          answer = await claude.sortReply(text);
        } catch (err) {
          console.error("Sales reply not sorted:", err instanceof Error ? err.name : "unknown error");
          return;
        }
      }
      const [row] = await this.deps.db.query<{ sorted: boolean }>(`select private.sort_sales_reply($1, $2, $3) as sorted`, [
        entry.id,
        answer.label,
        [LABEL_WORDS[answer.label], answer.summary].filter(Boolean).join(": "),
      ]);
      if (row?.sorted) this.run.sorted += 1;
    });
  }

  /** Sent mail to one person who isn't in the tracker, isn't a member or a buyer, and hasn't been looked at. */
  async findSales() {
    const claude = this.deps.salesClaude();
    if (!claude || this.outOfTime) return;
    const own = ownDomain(this.deps.siteUrl());
    const since = this.box.searched_at ? Number(this.box.searched_at) - OVERLAP_MS : Date.now() - FIRST_LOOK_DAYS.sent * 86_400_000;
    const mails = await this.read(`in:sent after:${seconds(since)} -in:chats`, MAX_FOUND_PER_SEARCH);
    if (!mails) return;
    // The first email to each address says best what it was about.
    const first = new Map<string, MailSummary>();
    for (const mail of mails) {
      const [address, ...others] = mail.to.filter((to) => domainOf(to) !== own);
      if (!mail.sent || mail.automatic || !address || others.length > 0 || !isPlainEmailAddress(address)) continue;
      if (!first.has(address)) first.set(address, mail);
    }
    const hashes = new Map([...first.keys()].map((address) => [this.mail.hash(address), address]));
    const addresses = [...first.keys()];
    if (addresses.length > 0) {
      const skip = await this.deps.db.query<{ address: string }>(
        `select email as address from private.sales_people where email = any($1::text[])
         union select lower(email) from auth.users where lower(email) = any($1::text[])
         union select lower(buyer_email) from public.orders where lower(buyer_email) = any($1::text[])
         union select lower(contact_email) from public.organisers where lower(contact_email) = any($1::text[])`,
        [addresses],
      );
      const seen = await this.deps.db.query<{ address_hash: string }>(
        `select address_hash from private.sales_found where address_hash = any($1::text[])`,
        [[...hashes.keys()]],
      );
      for (const { address } of skip) first.delete(address);
      for (const { address_hash } of seen) first.delete(hashes.get(address_hash) ?? "");
    }
    const waiting = [...first];
    const batch = waiting.slice(0, SALES_MAIL_RUN.found);
    for (let i = 0; i < batch.length; i += 20) {
      if (this.outOfTime) return;
      const part = batch.slice(i, i + 20);
      let answers: ({ track: SalesTrack; org: string; summary: string } | null)[];
      try {
        answers = await claude.findSales(
          part.map(([address, mail]) => ({ domain: domainOf(address), name: mail.toName, subject: mail.subject, snippet: mail.snippet })),
        );
      } catch (err) {
        console.error("Sent mail not sorted:", err instanceof Error ? err.name : "unknown error");
        return;
      }
      const rows = part.map(([address, mail], n) => {
        const answer = answers[n];
        return {
          hash: this.mail.hash(address),
          state: answer ? "offered" : "done",
          email: answer ? address : "",
          name: answer ? mail.toName : "",
          org: answer?.org ?? "",
          track: answer?.track ?? null,
          summary: answer?.summary ?? "",
        };
      });
      await this.deps.db.query(
        `insert into private.sales_found (address_hash, state, email, name, org, track, summary)
         select r.hash, r.state, r.email, r.name, r.org, r.track, r.summary
           from jsonb_to_recordset($1::text::jsonb) as r(hash text, state text, email text, name text, org text, track text, summary text)
         on conflict (address_hash) do nothing`,
        [JSON.stringify(rows)],
      );
      this.run.found += rows.filter((row) => row.state === "offered").length;
    }
    if (waiting.length > batch.length) return;
    await this.deps.db.query(`update private.sales_mailboxes set searched_at = $2 where id = $1`, [this.box.id, this.startedAt.toISOString()]);
  }
}
