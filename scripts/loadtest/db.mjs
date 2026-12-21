#!/usr/bin/env node
// The load test's database steps (docs/load-testing.md). Plain Node with the app's own `postgres` package.
//
//   node scripts/loadtest/db.mjs migrate   — create LOADTEST_DB on a LOCAL server and apply Supabase's auth stubs
//                                            and every migration, in order (as the API tests do), then mark it
//                                            as a load-test database (the marker below). Local only.
//   node scripts/loadtest/db.mjs seed      — a new published paid event (one general admission ticket type),
//                                            its organiser with payouts on the stand-in's account; prints its id.
//                                            A fresh event per run: nothing is ever deleted.
//   node scripts/loadtest/db.mjs verify EVENT_ID — the integrity checks after a run (oversell, duplicate tickets,
//                                            orders by status, stuck orders), as JSON. Exit 1 if an invariant broke.
//   node scripts/loadtest/db.mjs marker-sql — prints the marker's SQL (touches no database), for a separate TEST
//                                            Supabase project's SQL editor (docs/load-testing.md).
//
// Settings: DATABASE_URL (required: a scratch database, or a separate TEST Supabase project's), LOADTEST_DB
// (migrate: the database to create, default sheltuh_loadtest), LOADTEST_CAPACITY (seed: 300),
// LOADTEST_PRICE_CENTS (seed: 2500), LOADTEST_STRIPE_ACCOUNT (seed: acct_standin_loadtest).
//
// Safety: `seed` and `verify` touch nothing until they've found the marker table `loadtest.marker` with its one
// row (MARKER_NOTE): it exists only on a database made for load tests, because only `migrate` creates it (on a
// database it has just created, on this machine), or someone ran the one-off SQL in docs/load-testing.md on a
// separate TEST Supabase project by hand. The live database never has it, so no setting or string can point
// these steps at it. `migrate` never runs off this machine and never touches an existing database.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [command, ...args] = process.argv.slice(2);
const env = process.env;

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The marker's one row: what a load-test database says about itself. */
const MARKER_NOTE = "sheltuh load-test database: never production";
/** Creates the marker (migrate's last step, on the database it has just made). */
const MARKER_SQL = `
  create schema loadtest;
  create table loadtest.marker (
    id integer primary key check (id = 1),
    note text not null check (note = '${MARKER_NOTE}'),
    created_at timestamptz not null default now()
  );
  alter table loadtest.marker enable row level security;
  revoke all on schema loadtest from public;
  insert into loadtest.marker (id, note) values (1, '${MARKER_NOTE}');`;

// Prints the SQL only: no database needed or touched.
if (command === "marker-sql") {
  console.log(MARKER_SQL.trim());
  process.exit(0);
}

const databaseUrl = env.DATABASE_URL?.trim();
if (!databaseUrl) fail("Set DATABASE_URL to a scratch database (see docs/load-testing.md).");
const url = new URL(databaseUrl);
const local = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname);
const connect = (u) => postgres(u, { max: 1, onnotice: () => {}, ...(local ? {} : { ssl: "require", prepare: false }) });

/**
 * Refuses (exit 1, nothing done) unless this database has the load-test marker. Read-only: a to_regclass lookup,
 * then the marker's row. Run before anything else touches the database.
 */
async function requireMarker(sql) {
  const [found] = await sql`select to_regclass('loadtest.marker') is not null as present`;
  const [row] = found.present ? await sql`select note from loadtest.marker where id = 1` : [];
  if (row?.note === MARKER_NOTE) return;
  await sql.end();
  fail(
    `Refusing ${url.hostname}: this database has no load-test marker (loadtest.marker), so it isn't one made for load ` +
      "tests. Locally, create one with `node scripts/loadtest/db.mjs migrate`; for a separate TEST Supabase project, " +
      "see docs/load-testing.md. Never the live database.",
  );
}

async function migrate() {
  if (!local) fail("migrate only runs on this machine; a test Supabase project gets its migrations with `supabase db push`.");
  const name = env.LOADTEST_DB?.trim() || "sheltuh_loadtest";
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) fail("LOADTEST_DB must be a plain lower-case database name.");
  const admin = connect(databaseUrl);
  const [exists] = await admin`select 1 from pg_database where datname = ${name}`;
  if (exists) {
    await admin.end();
    fail(`Database ${name} already exists: pick another LOADTEST_DB (nothing is dropped).`);
  }
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const target = new URL(databaseUrl);
  target.pathname = `/${name}`;
  const sql = connect(target.toString());
  const dir = path.join(root, "supabase/migrations");
  const files = [path.join(root, "supabase/test/supabase-stubs.sql"), ...readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => path.join(dir, f))];
  for (const file of files) await sql.unsafe(readFileSync(file, "utf8"));
  // Its own step, last: only a database made here (or marked by hand as a test project) ever has it.
  await sql.unsafe(MARKER_SQL);
  await sql.end();
  console.log(`Created ${name} with ${files.length - 1} migrations. DATABASE_URL=${target.toString()}`);
}

async function seed() {
  const capacity = Number(env.LOADTEST_CAPACITY ?? 300);
  const priceCents = Number(env.LOADTEST_PRICE_CENTS ?? 2500);
  const account = env.LOADTEST_STRIPE_ACCOUNT?.trim() || "acct_standin_loadtest";
  if (!Number.isInteger(capacity) || capacity < 1) fail("LOADTEST_CAPACITY must be a positive whole number.");
  if (!Number.isInteger(priceCents) || priceCents < 100) fail("LOADTEST_PRICE_CENTS must be at least 100.");
  const sql = connect(databaseUrl);
  await requireMarker(sql);
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const eventId = await sql.begin(async (tx) => {
    // One organiser for every run (its Stripe account id is unique), with payouts on: what checkout requires.
    let [organiser] = await tx`select id from public.organisers where stripe_account_id = ${account}`;
    if (!organiser) {
      const [user] = await tx`
        insert into auth.users (id, email, email_confirmed_at)
        values (gen_random_uuid(), ${`loadtest-organiser-${run}@example.com`}, now()) returning id`;
      [organiser] = await tx`
        insert into public.organisers (owner_user_id, display_name, contact_email, description, categories, status,
                                       stripe_account_id, payouts_enabled)
        values (${user.id}, 'Load Test Organiser', ${`loadtest-organiser-${run}@example.com`}, 'Load test only.',
                '{live-music}', 'approved', ${account}, true)
        returning id`;
    }
    const [event] = await tx`
      insert into public.events (organiser_id, slug, title, description, category, venue_name, venue_address, suburb,
                                 starts_at, ends_at, status)
      values (${organiser.id}, ${`load-test-${run}`}, ${`Load test ${run}`}, 'Load test only.', 'live-music',
              'Test Hall', '1 Test Street', 'Fitzroy', now() + interval '30 days', now() + interval '30 days 4 hours',
              'published')
      returning id`;
    await tx`
      insert into public.ticket_types (event_id, id, position, name, price_cents, fee_policy, quantity_available)
      values (${event.id}, 'ga', 0, 'General admission', ${priceCents}, 'buyer-pays', ${capacity})`;
    return event.id;
  });
  await sql.end();
  console.log(JSON.stringify({ eventId, ticketTypeId: "ga", capacity, priceCents }));
}

async function verify(eventId) {
  if (!/^[0-9a-f-]{36}$/.test(eventId ?? "")) fail("verify needs the event id.");
  const sql = connect(databaseUrl);
  await requireMarker(sql);
  const types = await sql`
    select id, quantity_available, quantity_sold from public.ticket_types where event_id = ${eventId} order by position`;
  const orders = await sql`
    select status::text, count(*)::int as orders,
           coalesce(sum((select sum((li->>'quantity')::int) from jsonb_array_elements(line_items) li)), 0)::int as tickets_ordered
      from public.orders where event_id = ${eventId} group by status order by status`;
  const [tickets] = await sql`
    select count(*)::int as live_tickets, count(distinct t.code)::int as distinct_codes,
           coalesce(sum(coalesce(t.group_size, 1)), 0)::int as people
      from public.tickets t join public.orders o on o.id = t.order_id
     where t.event_id = ${eventId} and o.status = 'paid'`;
  const [allTickets] = await sql`select count(*)::int as n from public.tickets where event_id = ${eventId}`;
  // A paid order's tickets must be exactly what it ordered; anything else is a duplicate (or a loss).
  const mismatched = await sql`
    select o.id, (select sum((li->>'quantity')::int) from jsonb_array_elements(o.line_items) li)::int as ordered,
           (select count(*) from public.tickets t where t.order_id = o.id)::int as issued
      from public.orders o where o.event_id = ${eventId} and o.status = 'paid'
     and (select count(*) from public.tickets t where t.order_id = o.id)
         <> (select sum((li->>'quantity')::int) from jsonb_array_elements(o.line_items) li)`;
  const [buyers] = await sql`
    select count(*)::int as buyers_with_two_paid_orders from (
      select lower(buyer_email) from public.orders where event_id = ${eventId} and status = 'paid' and buyer_email is not null
       group by lower(buyer_email) having count(*) > 1) x`;
  const [sessions] = await sql`
    select count(*)::int as orders_with_session, count(distinct stripe_checkout_session_id)::int as distinct_sessions
      from public.orders where event_id = ${eventId} and stripe_checkout_session_id is not null`;
  // Throughput: from the first order to the last one paid (orders.updated_at moves when it's paid).
  const [saleWindow] = await sql`
    select extract(epoch from max(updated_at) filter (where status = 'paid') - min(created_at))::float as seconds,
           count(*) filter (where status = 'paid')::int as paid_orders
      from public.orders where event_id = ${eventId}`;
  const [exceptions] = await sql`
    select count(*)::int as n from private.payment_exceptions pe join public.orders o on o.id = pe.order_id where o.event_id = ${eventId}`;
  await sql.end();

  const capacity = types.reduce((n, t) => n + t.quantity_available, 0);
  const sold = types.reduce((n, t) => n + t.quantity_sold, 0);
  const result = {
    eventId,
    capacity,
    quantitySold: sold,
    paidTicketsIssued: tickets.live_tickets,
    paidPeople: tickets.people,
    oversell: Math.max(0, tickets.people - capacity),
    soldCounterMatchesTickets: sold === tickets.people,
    duplicateTicketCodes: tickets.live_tickets - tickets.distinct_codes,
    paidOrdersWithWrongTicketCount: mismatched.length,
    buyersWithTwoPaidOrders: buyers.buyers_with_two_paid_orders,
    ticketsOnUnpaidOrders: allTickets.n - tickets.live_tickets,
    ordersByStatus: Object.fromEntries(orders.map((o) => [o.status, { orders: o.orders, tickets: o.tickets_ordered }])),
    sessionsShared: sessions.orders_with_session - sessions.distinct_sessions,
    paymentExceptions: exceptions.n,
    saleWindowSeconds: saleWindow.seconds === null ? null : Math.round(saleWindow.seconds * 10) / 10,
    paidOrdersPerSecond: saleWindow.seconds ? Math.round((saleWindow.paid_orders / saleWindow.seconds) * 100) / 100 : null,
    paidTicketsPerSecond: saleWindow.seconds ? Math.round((tickets.people / saleWindow.seconds) * 100) / 100 : null,
  };
  const broken =
    result.oversell > 0 ||
    !result.soldCounterMatchesTickets ||
    result.duplicateTicketCodes > 0 ||
    result.paidOrdersWithWrongTicketCount > 0 ||
    result.sessionsShared > 0;
  console.log(JSON.stringify({ ...result, invariantsHold: !broken }, null, 2));
  if (broken) process.exit(1);
}

if (command === "migrate") await migrate();
else if (command === "seed") await seed();
else if (command === "verify") await verify(args[0]);
else fail("Usage: node scripts/loadtest/db.mjs migrate | seed | verify EVENT_ID | marker-sql");
