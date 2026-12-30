-- Short readable addresses for organiser pages: /organisers/mkay-presents
-- rather than /organisers/<uuid> (docs/architecture.md, "Organiser addresses").
--
--   * public.organisers.slug: the address. Unique, lower-case ASCII letters and
--     digits in hyphen-separated words, at most 80 characters, never shaped
--     like a uuid (so /organisers/<uuid> can't be mistaken for one) and never
--     one of the words below /organisers/ that are pages of their own (apply,
--     join, submit, ...).
--   * Set once, the first time the organiser is approved (a trigger, so every
--     way an organiser becomes approved gets one: an admin's approval, an
--     organiser link, an admin-created organiser), from the display name at
--     that moment, and never changed after (a second trigger refuses it), so
--     a page's address doesn't move when anything about the organiser does.
--     Every approved organiser has one (a check constraint). A pending or
--     rejected applicant has none: their name may still change, and their
--     page isn't public.
--   * From the name: lower case; accents and umlauts dropped (u for u-umlaut,
--     e for e-acute), ss/ae/oe/o/d/th/l for the letters Unicode doesn't take
--     apart; apostrophes and dots joined ("M.Kay" is mkay); "&" is "and";
--     every other run of anything a hyphen; cut to 60 at a word. A name with
--     nothing left (emoji only, or a script with no Latin form) is "host". A
--     taken one gets -2, -3 and so on: the earliest approved keeps the plain
--     one, as below.
--   * Two approvals at once are taken one at a time (an advisory lock), so
--     they can't both pick the same address; the unique constraint backs that.
--   * The old address keeps working: /organisers/<uuid> still finds the
--     organiser and redirects to the new address (the app, not the database).
--
-- Backfill: every organiser approved now, oldest application first (of two
-- named "M.Kay Presents", the one that applied first keeps mkay-presents and
-- the other is mkay-presents-2). updated_at is left as it was: the
-- trigger that sets it is off for the backfill, in the same statement.
--
-- Access model as everywhere: RLS stays on, no policies, no grants to anon or
-- authenticated; the new functions are private, pin search_path and revoke
-- execute. The API reads the column (lib/server/records.ts); nothing writes it
-- but the trigger.
--
-- Additive: one nullable column, so the code live before it carries on; the
-- code that reads it also runs before it's applied (every organiser address is
-- then the uuid one). Not destructive. Reversible: drop the two triggers, the
-- three constraints, the five functions and the column, in that order; any
-- shared or indexed slug address then stops working (the uuid ones keep
-- working). Nothing else is lost.

set local lock_timeout = '5s';

alter table public.organisers add column slug text;

-- The words below /organisers/ that are, or may become, pages of their own.
create function private.organiser_slug_ok(p_slug text) returns boolean
language sql immutable
set search_path = ''
as $$
  select p_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     and char_length(p_slug) <= 80
     and p_slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and p_slug <> all (array['apply', 'join', 'submit', 'me', 'new', 'edit', 'settings', 'dashboard', 'admin', 'api'])
$$;

-- The address a name reads as, before de-duplication; null when nothing is left.
create function private.organiser_slug_base(p_name text) returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v text := lower(normalize(coalesce(p_name, ''), NFKC));
begin
  -- Letters NFKD doesn't take apart into a letter and a mark.
  v := replace(replace(replace(replace(v, 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'þ', 'th');
  v := translate(v, 'øđðłıħŧ', 'oddliht');
  -- Accents and umlauts: the letter without its marks (ü is u, é is e).
  v := regexp_replace(normalize(v, NFKD), '[\u0300-\u036f]', '', 'g');
  -- Apostrophes and dots join the letters either side: "M.Kay" is mkay, "Mia's" is mias.
  v := regexp_replace(v, '[''`.\u2018\u2019]', '', 'g');
  v := replace(v, '&', ' and ');
  v := btrim(regexp_replace(v, '[^a-z0-9]+', '-', 'g'), '-');
  if char_length(v) > 60 then
    -- At a word: up to the last hyphen within 60, unless the 61st is one.
    v := case when substr(v, 61, 1) = '-' or position('-' in left(v, 60)) = 0 then left(v, 60)
              else regexp_replace(left(v, 60), '-[^-]*$', '') end;
    v := btrim(v, '-');
  end if;
  return nullif(v, '');
end;
$$;

-- The first free address for the name: the base, then base-2, base-3, ...
-- `p_id`'s own row doesn't count as taken.
create function private.next_organiser_slug(p_name text, p_id uuid) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_base text := coalesce(private.organiser_slug_base(p_name), 'host');
  v_slug text := v_base;
  v_n integer := 1;
begin
  loop
    if private.organiser_slug_ok(v_slug)
       and not exists (select 1 from public.organisers o where o.slug = v_slug and o.id is distinct from p_id) then
      return v_slug;
    end if;
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
end;
$$;

-- Backfill, oldest application first, with updated_at left alone (one
-- statement: if any of it fails, none of it, the trigger included, sticks).
do $$
declare
  r record;
begin
  alter table public.organisers disable trigger organisers_set_updated_at;
  for r in
    select o.id, o.display_name from public.organisers o
     where o.status = 'approved' and o.slug is null
     order by o.created_at, o.id
  loop
    update public.organisers set slug = private.next_organiser_slug(r.display_name, r.id) where id = r.id;
  end loop;
  alter table public.organisers enable trigger organisers_set_updated_at;
end;
$$;

-- Served by its own index: the profile page's and API's lookup by address.
alter table public.organisers
  add constraint organisers_slug_key unique (slug),
  add constraint organisers_slug_format check (private.organiser_slug_ok(slug)),
  add constraint organisers_approved_slug check (status <> 'approved' or slug is not null);

-- An organiser becoming approved without an address gets one.
create function private.organisers_assign_slug() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- One at a time, held until this is saved: the next approval sees this address as taken.
  perform pg_advisory_xact_lock(hashtextextended('organiser slug', 0));
  new.slug := private.next_organiser_slug(new.display_name, new.id);
  return new;
end;
$$;
create trigger organisers_assign_slug before insert or update of status on public.organisers
  for each row when (new.status = 'approved' and new.slug is null)
  execute function private.organisers_assign_slug();

-- Set once: a shared or indexed address never moves to another page.
create function private.organisers_slug_stable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'An organiser''s address can''t change once it''s set'
    using errcode = 'check_violation', constraint = 'organisers_slug_stable';
end;
$$;
create trigger organisers_slug_stable before update of slug on public.organisers
  for each row when (old.slug is not null and new.slug is distinct from old.slug)
  execute function private.organisers_slug_stable();

revoke all on function private.organiser_slug_ok(text) from public, anon, authenticated;
revoke all on function private.organiser_slug_base(text) from public, anon, authenticated;
revoke all on function private.next_organiser_slug(text, uuid) from public, anon, authenticated;
revoke all on function private.organisers_assign_slug() from public, anon, authenticated;
revoke all on function private.organisers_slug_stable() from public, anon, authenticated;
