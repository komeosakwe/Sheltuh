-- The sales tracker for admins (docs/architecture.md, "Sales tracker"): who
-- we're talking to about selling tickets, sponsoring or funding, what we've
-- done with each of them, and each day's targets. Read and written only by
-- /api/admin/sales.
--
-- Access model as everywhere: RLS on, no policies, no grants to anon or
-- authenticated. Additive: nothing existing changes. Reversible: drop the
-- three tables (destructive once used).

set local lock_timeout = '5s';

create table private.sales_people (
  id uuid primary key default gen_random_uuid(),
  name text not null default '' check (char_length(name) <= 200),
  org text not null default '' check (char_length(org) <= 200),
  email text not null default '' check (char_length(email) <= 320 and email = lower(email)),
  link text not null default '' check (char_length(link) <= 500),
  track text not null check (track in ('host', 'sponsor', 'funding')),
  stage text not null default 'todo' check (stage in ('todo', 'contacted', 'talking', 'won', 'closed')),
  next_step text not null default '' check (char_length(next_step) <= 200),
  next_date date,
  -- Where the address is published, or who introduced us (Spam Act 2003).
  email_source text not null default '' check (char_length(email_source) <= 500),
  notes text not null default '' check (char_length(notes) <= 5000),
  do_not_contact boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_people_named check (name <> '' or org <> '' or email <> '')
);
create unique index sales_people_email_key on private.sales_people (email) where email <> '';
create index sales_people_created_by_idx on private.sales_people (created_by) where created_by is not null;

create table private.sales_log (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references private.sales_people (id) on delete cascade,
  kind text not null check (kind in ('email', 'call', 'message', 'meeting', 'reply', 'note')),
  note text not null default '' check (char_length(note) <= 1000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index sales_log_person_idx on private.sales_log (person_id, created_at);
create index sales_log_created_by_idx on private.sales_log (created_by) where created_by is not null;

create table private.sales_targets (
  track text primary key check (track in ('host', 'sponsor', 'funding')),
  per_day integer not null check (per_day between 0 and 99)
);
insert into private.sales_targets (track, per_day) values ('host', 6), ('sponsor', 2), ('funding', 1);

alter table private.sales_people enable row level security;
alter table private.sales_log enable row level security;
alter table private.sales_targets enable row level security;
revoke all on table private.sales_people, private.sales_log, private.sales_targets from public, anon, authenticated;
