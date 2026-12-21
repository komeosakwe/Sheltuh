-- The weekly "what's on" email, sent through beehiiv (docs/architecture.md,
-- "Weekly email (beehiiv)").
--
-- Our database holds the record of consent; beehiiv only gets a copy. Every
-- opt-in or opt-out is one call of private.set_newsletter_subscription, which
-- appends a consent row (who, when, from where, and the exact wording they
-- saw, from the registry in lib/newsletter.ts) and bumps the subscriber's
-- desired-state version. A sync worker (lib/server/newsletter.ts) sends the
-- latest state to beehiiv and records the outcome, lease-checked.
--
--   * private.newsletter_subscribers: one row per address (unique on
--     lower(email)). `status` is what the person last asked for; `source` is
--     where that last action came from (sent to beehiiv as utm_medium).
--     `version` counts actions; `synced_version` is the newest one beehiiv
--     has confirmed (a row is due while synced_version < version and
--     next_sync_at is set; next_sync_at null means stopped: in sync, or a
--     subscribe beehiiv rejected). `provider_contacted`: a subscribe may have
--     reached beehiiv (set when one is claimed), so an unsubscribe of a row
--     never contacted is recorded as synced without a call.
--     `provider_subscribed`: beehiiv has accepted a subscribe of this row (a
--     2xx), so a 404 on its unsubscribe is a problem (retried and alerted),
--     not "nothing to undo". `reactivated_version` and `welcome_requested`:
--     the first-attempt flags, taken when a subscribe is claimed (beehiiv's
--     `reactivate_existing` once per version, its welcome email once per
--     row), so a retry after a call whose outcome wasn't recorded doesn't
--     ask again; given back only when beehiiv answered without acting
--     (401/403/404 on a subscribe, 429, or 400/422). The lease
--     (lease_token, lease_expires_at, 2 minutes) gives a row to one worker
--     at a time. `last_sync_error` is a short code (^[a-z_]{1,40}$), never a
--     provider message.
--   * private.newsletter_consents: append-only, one row per action
--     (subscribe or unsubscribe): the account (set null if it's deleted), the
--     source, the consent version and wording (required for a subscribe; the
--     version always names its own source), when it was asked for
--     (consented_at: for the footer, when the link was requested) and when
--     the address was confirmed as the person's (confirmed_at: subscribes
--     only). No IP address and no user agent. A trigger refuses updates
--     except the foreign key's own set-null (as order_email_changes).
--   * private.newsletter_confirmations: the footer's double opt-in links
--     (SHA-256 of the emailed token, never the token), with the wording the
--     person saw. Only footer versions (^footer-YYYY-MM$).
--
-- Functions (plpgsql, search_path pinned, not security definer, execute
-- revoked from PUBLIC, anon and authenticated):
--   * set_newsletter_subscription: the one writer of a subscriber's state
--     and its consent row. Returns (result, subscriber_id): subscribed,
--     unsubscribed, noop (an unsubscribe of an address with no row: nothing
--     written) or, with p_skip_if_subscribed (the signed-in PUT), unchanged
--     (a subscribe of an address already subscribed: nothing written, no
--     sync).
--   * request_newsletter_confirmation: a footer link, in
--     request_waitlist_join's order: the platform caps (read-only), the
--     address's advisory lock, its cap (3 links per normalised address,
--     private.email_key, per 24 hours: capped), the platform caps taken
--     (newsletter_links_hour 20, newsletter_links_day 100: the links share
--     the Workspace SMTP quota with ticket emails), the insert.
--     Returns created, capped, busy (the hourly cap) or busy_daily.
--   * confirm_newsletter_subscription: by token hash; locks the token, then
--     subscribes (source footer, consented_at the link's created_at).
--     Returns (result, subscriber_id): confirmed, unknown, expired or used.
--   * claim_newsletter_syncs / finish_newsletter_sync: the worker's lease and
--     outcome (synced, retry with back-off 5 min, 30 min, 2 h, 6 h, then
--     24 h or Retry-After if longer, rejected). The claim takes the
--     first-attempt flags and returns them (reactivate, welcome). An action
--     that bumps the version while a call is in flight leaves the row due:
--     the older call's outcome never stops or delays the newer state.
--   * purge_newsletter_data: unconfirmed confirmation links once they
--     expire (the per-address cap looks back 24 hours, a link lasts 72),
--     confirmed ones 7 days after they expire, and unsubscribed subscribers
--     (with their consent rows) 2 years after unsubscribing, once beehiiv
--     has that unsubscribe. Called by the newsletter cron (GET
--     /api/cron/newsletter) before each sync.
--
-- Locks: the address's advisory lock, then a confirmation token, then the
-- subscriber row. set_newsletter_subscription takes the subscriber row only
-- (one upsert or update); claim and finish take subscriber rows only.
--
-- Indexes: newsletter_subscribers_email_key (unique lower(email)) serves the
-- upsert and the signed-in GET; newsletter_subscribers_due_idx (next_sync_at,
-- partial on rows out of sync and not stopped) the worker's claim and the
-- overdue-unsubscribe count; newsletter_subscribers_unsubscribed_idx
-- (status_changed_at, unsubscribed only) the purge;
-- newsletter_consents_subscriber_idx the cascade, the support runbook and the
-- overdue count's newest action; newsletter_consents_user_idx the auth.users
-- set-null; newsletter_confirmations_email_key_idx the per-address cap; and
-- newsletter_confirmations_expires_idx the purge.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated.
--
-- No existing table, column, index or function is changed.
--
-- Not destructive on the way in. The way out: roll the code back and leave
-- this in place (nothing older reads it). Dropping it is destructive: the
-- consent rows are the record of who agreed to the weekly email, and when, to
-- which wording (Spam Act 2003). Export them first, and unsubscribe everyone
-- in beehiiv who isn't in the export. Then drop functions
-- private.purge_newsletter_data, private.finish_newsletter_sync,
-- private.claim_newsletter_syncs, private.confirm_newsletter_subscription,
-- private.request_newsletter_confirmation and
-- private.set_newsletter_subscription; tables private.newsletter_confirmations,
-- private.newsletter_consents and private.newsletter_subscribers; then
-- function private.newsletter_consents_append_only.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table private.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  -- As typed (a plain address, lib/server/email-address.ts), to send to.
  email text not null check (char_length(email) between 3 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  status text not null check (status in ('subscribed', 'unsubscribed')),
  -- Where the latest action came from.
  source text not null check (source in ('web_signup', 'footer', 'app_signup', 'settings', 'support')),
  status_changed_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  synced_version integer not null default 0,
  provider_contacted boolean not null default false,
  -- beehiiv accepted a subscribe of this row (any 2xx).
  provider_subscribed boolean not null default false,
  -- The newest version a subscribe was claimed with reactivate_existing (once per version).
  reactivated_version integer not null default 0,
  -- A subscribe was claimed with send_welcome_email (once per row).
  welcome_requested boolean not null default false,
  sync_attempts integer not null default 0 check (sync_attempts >= 0),
  -- Null: stopped (in sync, or a subscribe the provider rejected).
  next_sync_at timestamptz default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  last_sync_error text check (last_sync_error ~ '^[a-z_]{1,40}$'),
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint newsletter_subscribers_synced_version check (synced_version between 0 and version),
  constraint newsletter_subscribers_reactivated_version check (reactivated_version between 0 and version),
  constraint newsletter_subscribers_lease_pair check ((lease_token is null) = (lease_expires_at is null))
);

create unique index newsletter_subscribers_email_key on private.newsletter_subscribers (lower(email));
create index newsletter_subscribers_due_idx on private.newsletter_subscribers (next_sync_at)
  where synced_version < version and next_sync_at is not null;
create index newsletter_subscribers_unsubscribed_idx on private.newsletter_subscribers (status_changed_at)
  where status = 'unsubscribed';

create trigger newsletter_subscribers_set_updated_at before update on private.newsletter_subscribers
  for each row execute function public.set_updated_at();

create table private.newsletter_consents (
  id bigint generated always as identity primary key,
  subscriber_id uuid not null references private.newsletter_subscribers (id) on delete cascade,
  -- The signed-in account that asked; null for the footer, support, and once the account is deleted.
  user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('subscribe', 'unsubscribe')),
  source text not null check (source in ('web_signup', 'footer', 'app_signup', 'settings', 'support')),
  -- lib/newsletter.ts's registry: "<source>-YYYY-MM" and its exact wording.
  consent_version text check (consent_version ~ '^[a-z_]{1,20}-[0-9]{4}-[0-9]{2}$'),
  consent_text text check (char_length(consent_text) between 1 and 1000),
  -- When the person asked (the footer: when the link was requested).
  consented_at timestamptz not null,
  -- When the address was confirmed as theirs (the footer's link pressed; a signed-in, verified account's request).
  confirmed_at timestamptz,
  -- When the row was written, under the subscriber's lock: one subscriber's rows sort in the order they were made.
  created_at timestamptz not null default clock_timestamp(),
  constraint newsletter_consents_subscribe_wording check (
    action <> 'subscribe' or (consent_version is not null and consent_text is not null)),
  constraint newsletter_consents_version_source check (
    consent_version is null or left(consent_version, char_length(source) + 1) = source || '-'),
  constraint newsletter_consents_wording_pair check ((consent_version is null) = (consent_text is null)),
  constraint newsletter_consents_confirmed check ((action = 'subscribe') = (confirmed_at is not null))
);

create index newsletter_consents_subscriber_idx on private.newsletter_consents (subscriber_id, created_at desc);
create index newsletter_consents_user_idx on private.newsletter_consents (user_id) where user_id is not null;

create table private.newsletter_confirmations (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  email text not null check (char_length(email) between 3 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  -- private.email_key(email): the per-address cap.
  email_key text not null check (char_length(email_key) between 3 and 254),
  consent_version text not null check (consent_version ~ '^footer-[0-9]{4}-[0-9]{2}$'),
  consent_text text not null check (char_length(consent_text) between 1 and 1000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  constraint newsletter_confirmations_expiry check (expires_at > created_at)
);

create index newsletter_confirmations_email_key_idx on private.newsletter_confirmations (email_key, created_at);
create index newsletter_confirmations_expires_idx on private.newsletter_confirmations (expires_at);

alter table private.newsletter_subscribers enable row level security;
alter table private.newsletter_consents enable row level security;
alter table private.newsletter_confirmations enable row level security;
revoke all on private.newsletter_subscribers, private.newsletter_consents, private.newsletter_confirmations
  from public, anon, authenticated;
revoke all on sequence private.newsletter_consents_id_seq from public, anon, authenticated;

-- Append-only: a consent row can't be rewritten. The one update allowed is the
-- foreign key's own `on delete set null` of user_id when that account is
-- deleted. Deletes are allowed only so the rows go with their subscriber (the
-- purge, or support's erasure runbook).
create function private.newsletter_consents_append_only() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is null
     and old.user_id is not null
     and (new.id, new.subscriber_id, new.action, new.source, new.consent_version, new.consent_text,
          new.consented_at, new.confirmed_at, new.created_at)
         is not distinct from
         (old.id, old.subscriber_id, old.action, old.source, old.consent_version, old.consent_text,
          old.consented_at, old.confirmed_at, old.created_at) then
    return new;
  end if;
  raise exception 'private.newsletter_consents is append-only';
end;
$$;

create trigger newsletter_consents_append_only
  before update on private.newsletter_consents
  for each row execute function private.newsletter_consents_append_only();

-- ---------------------------------------------------------------------------
-- Writing the state and its consent
-- ---------------------------------------------------------------------------

-- Subscribes (p_subscribed true) or unsubscribes an address, and appends the
-- consent row, in one statement each under the subscriber's row lock. Every
-- action bumps the version and makes the row due now (sync_attempts 0, no
-- error), so the worker sends the newest state. A subscribe needs the consent
-- version and its wording (the consent table's checks). An unsubscribe of an
-- address with no row writes nothing ('noop'). With p_skip_if_subscribed, a
-- subscribe of an address already subscribed writes nothing either
-- ('unchanged', with its subscriber_id): no version bump, so no sync and no
-- beehiiv reactivation of someone who unsubscribed there. A row beehiiv
-- refused (stopped with last_sync_error 'invalid_request') doesn't count as
-- subscribed for that: GET /api/me/newsletter reads it as off, so subscribing
-- again is a real action and is sent again. p_user_id is kept
-- only while that account exists. Returns (result, subscriber_id):
-- 'subscribed', 'unsubscribed', 'unchanged' or 'noop' (subscriber_id null).
create function private.set_newsletter_subscription(
  p_email text, p_user_id uuid, p_subscribed boolean, p_source text,
  p_consent_version text, p_consent_text text, p_consented_at timestamptz default now(),
  p_skip_if_subscribed boolean default false,
  out result text, out subscriber_id uuid
)
language plpgsql
set search_path = ''
as $$
declare
  v_email text := btrim(p_email);
begin
  if v_email is null or p_subscribed is null or p_source is null then
    raise exception 'set_newsletter_subscription: email, subscribed and source are required' using errcode = '22023';
  end if;

  if p_subscribed and coalesce(p_skip_if_subscribed, false) then
    select s.id into subscriber_id from private.newsletter_subscribers s
     where lower(s.email) = lower(v_email) and s.status = 'subscribed'
       and not (s.next_sync_at is null and s.last_sync_error is not distinct from 'invalid_request')
       for update;
    if subscriber_id is not null then
      result := 'unchanged';
      return;
    end if;
  end if;

  if p_subscribed then
    insert into private.newsletter_subscribers as s (email, status, source)
    values (v_email, 'subscribed', p_source)
    on conflict ((lower(email))) do update
       set email = excluded.email,
           status = 'subscribed',
           source = excluded.source,
           status_changed_at = case when s.status = 'subscribed' then s.status_changed_at else now() end,
           version = s.version + 1,
           next_sync_at = now(),
           sync_attempts = 0,
           last_sync_error = null
    returning s.id into subscriber_id;
    result := 'subscribed';
  else
    update private.newsletter_subscribers s
       set status = 'unsubscribed',
           source = p_source,
           status_changed_at = case when s.status = 'unsubscribed' then s.status_changed_at else now() end,
           version = s.version + 1,
           next_sync_at = now(),
           sync_attempts = 0,
           last_sync_error = null
     where lower(s.email) = lower(v_email)
    returning s.id into subscriber_id;
    if subscriber_id is null then
      result := 'noop';
      return;
    end if;
    result := 'unsubscribed';
  end if;

  insert into private.newsletter_consents
    (subscriber_id, user_id, action, source, consent_version, consent_text, consented_at, confirmed_at)
  values (
    subscriber_id,
    (select u.id from auth.users u where u.id = p_user_id),
    case when p_subscribed then 'subscribe' else 'unsubscribe' end,
    p_source,
    p_consent_version,
    p_consent_text,
    coalesce(p_consented_at, now()),
    case when p_subscribed then now() end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- The footer's double opt-in
-- ---------------------------------------------------------------------------

-- A footer sign-up's confirmation link. The platform caps are checked
-- (read-only) before anything about the address, so their refusal is the same
-- whichever address asks; then the address's advisory lock serialises its
-- requests, so concurrent ones can't slip under its cap; the caps are taken
-- only for a link that's about to be sent. Returns:
--   'created'     the link is recorded (the API emails it)
--   'capped'      the address (normalised) already had 3 links in 24 hours:
--                 nothing recorded (the API answers the same 202)
--   'busy'        20 links platform-wide in the hour
--   'busy_daily'  100 links platform-wide in 24 hours
-- (the links go out over the Workspace SMTP account ticket emails use:
-- docs/architecture.md, "Accepted risks (weekly email)").
-- Whether the address is subscribed already isn't looked at: the same answer,
-- and the same email, whatever its history.
create function private.request_newsletter_confirmation(
  p_email text, p_token_hash text, p_version text, p_text text, p_ttl interval
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_email text := btrim(p_email);
  v_key text := private.email_key(btrim(p_email));
begin
  if private.platform_rate_limit_used_up('newsletter_links_hour', 20, interval '1 hour') then
    return 'busy';
  end if;
  if private.platform_rate_limit_used_up('newsletter_links_day', 100, interval '24 hours') then
    return 'busy_daily';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('newsletter_links:' || v_key, 0));
  if (select count(*) from private.newsletter_confirmations c
       where c.email_key = v_key and c.created_at > now() - interval '24 hours') >= 3 then
    return 'capped';
  end if;

  if not private.take_platform_rate_limit('newsletter_links_hour', 20, interval '1 hour') then
    return 'busy';
  end if;
  if not private.take_platform_rate_limit('newsletter_links_day', 100, interval '24 hours') then
    return 'busy_daily';
  end if;

  insert into private.newsletter_confirmations (token_hash, email, email_key, consent_version, consent_text, expires_at)
  values (p_token_hash, v_email, v_key, p_version, p_text, now() + p_ttl);
  return 'created';
end;
$$;

-- Confirms a footer sign-up by its link's token hash: locks the token, marks
-- it used and subscribes the address with the wording the link recorded
-- (source 'footer', consented_at the link's created_at). Returns (result,
-- subscriber_id): 'confirmed', 'unknown', 'expired' or 'used' (subscriber_id
-- only for 'confirmed').
create function private.confirm_newsletter_subscription(p_token_hash text, out result text, out subscriber_id uuid)
language plpgsql
set search_path = ''
as $$
declare
  v_token private.newsletter_confirmations;
  v_result text;
begin
  select * into v_token from private.newsletter_confirmations c
   where c.token_hash = p_token_hash
   for update;
  if not found then
    result := 'unknown';
    return;
  end if;
  if v_token.used_at is not null then
    result := 'used';
    return;
  end if;
  if v_token.expires_at <= now() then
    result := 'expired';
    return;
  end if;

  update private.newsletter_confirmations c set used_at = now() where c.token_hash = p_token_hash;
  select s.result, s.subscriber_id into v_result, subscriber_id
    from private.set_newsletter_subscription(
      v_token.email, null, true, 'footer', v_token.consent_version, v_token.consent_text, v_token.created_at) s;
  result := 'confirmed';
end;
$$;

-- ---------------------------------------------------------------------------
-- The sync worker
-- ---------------------------------------------------------------------------

-- Leases up to p_limit due rows (or only p_subscriber_id, if it's due) for 2
-- minutes, soonest first, skipping rows another worker holds. Due: out of
-- sync, not stopped, next_sync_at reached, and no live lease (a lapsed lease
-- is taken again). A claimed subscribe sets provider_contacted (from then on
-- the call may have reached the provider) and takes the first-attempt
-- flags: `reactivate` is true only for the first claim of this version,
-- `welcome` only for the row's first claimed subscribe ever. Both are
-- decided here, not from the outcome, so a call whose outcome was never
-- recorded (finish failed, the lease lapsed) isn't asked again; finish gives
-- them back only when beehiiv answered without acting. Returns the claimed
-- rows as they are now, with those two flags.
create function private.claim_newsletter_syncs(p_limit integer, p_subscriber_id uuid default null)
returns table (
  id uuid, email text, status text, source text, version integer,
  provider_contacted boolean, provider_subscribed boolean, reactivate boolean, welcome boolean,
  lease_token uuid
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select s.id, s.reactivated_version as was_reactivated, s.welcome_requested as was_welcomed
      from private.newsletter_subscribers s
     where s.synced_version < s.version
       and s.next_sync_at is not null
       and s.next_sync_at <= now()
       and (s.lease_expires_at is null or s.lease_expires_at <= now())
       and (p_subscriber_id is null or s.id = p_subscriber_id)
     order by s.next_sync_at, s.id
     limit greatest(coalesce(p_limit, 0), 0)
     for update of s skip locked
  )
  update private.newsletter_subscribers s
     set lease_token = gen_random_uuid(),
         lease_expires_at = now() + interval '2 minutes',
         provider_contacted = s.provider_contacted or s.status = 'subscribed',
         reactivated_version = case when s.status = 'subscribed' then s.version else s.reactivated_version end,
         welcome_requested = s.welcome_requested or s.status = 'subscribed'
    from due
   where s.id = due.id
  returning s.id, s.email, s.status, s.source, s.version, s.provider_contacted, s.provider_subscribed,
            (s.status = 'subscribed' and due.was_reactivated < s.version),
            (s.status = 'subscribed' and not due.was_welcomed),
            s.lease_token;
end;
$$;

-- Records one call's outcome for the lease holder only ('lost' otherwise,
-- nothing changed). p_version is the version the call sent.
-- p_provider_subscribed: the call was a subscribe beehiiv accepted (sets
-- provider_subscribed). p_unsent_reactivate / p_unsent_welcome: beehiiv
-- answered without acting on a call that took that first-attempt flag, so
-- the flag is given back for the next attempt (any outcome but 'synced').
--   'synced'    synced_version moves up to p_version; the row stops (next_sync_at
--               null, error cleared) if that's the newest version.
--   'retry'     due again after the back-off for its attempt (5 min, 30 min,
--               2 h, 6 h, then 24 h), or p_retry_after_seconds if longer (at
--               most 7 days); the error code is kept.
--   'rejected'  stopped (next_sync_at null) with the error code.
-- A newer action that arrived while the call was in flight (version >
-- p_version) leaves the row due as set_newsletter_subscription made it:
-- only the lease is released ('superseded'), so an older call never stops
-- or delays the newer state. Returns the outcome recorded.
create function private.finish_newsletter_sync(
  p_id uuid, p_lease_token uuid, p_version integer, p_outcome text,
  p_error_code text default null, p_retry_after_seconds integer default null,
  p_provider_subscribed boolean default false,
  p_unsent_reactivate boolean default false, p_unsent_welcome boolean default false
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v private.newsletter_subscribers;
  v_delay interval;
begin
  if p_outcome is null or p_outcome not in ('synced', 'retry', 'rejected') then
    raise exception 'finish_newsletter_sync: unknown outcome' using errcode = '22023';
  end if;
  select * into v from private.newsletter_subscribers s where s.id = p_id for update;
  if not found or v.lease_token is distinct from p_lease_token then
    return 'lost';
  end if;

  if p_outcome = 'synced' then
    update private.newsletter_subscribers s
       set synced_version = greatest(v.synced_version, least(p_version, v.version)),
           provider_subscribed = v.provider_subscribed or coalesce(p_provider_subscribed, false),
           synced_at = now(),
           lease_token = null,
           lease_expires_at = null,
           next_sync_at = case when p_version >= v.version then null else v.next_sync_at end,
           last_sync_error = case when p_version >= v.version then null else v.last_sync_error end
     where s.id = p_id;
    return 'synced';
  end if;

  if coalesce(p_unsent_reactivate, false) or coalesce(p_unsent_welcome, false) then
    update private.newsletter_subscribers s
       set reactivated_version = case when coalesce(p_unsent_reactivate, false) and v.reactivated_version = p_version
                                      then p_version - 1 else v.reactivated_version end,
           welcome_requested = case when coalesce(p_unsent_welcome, false) then false else v.welcome_requested end
     where s.id = p_id;
  end if;

  if v.version > p_version then
    update private.newsletter_subscribers s set lease_token = null, lease_expires_at = null where s.id = p_id;
    return 'superseded';
  end if;

  if p_outcome = 'rejected' then
    update private.newsletter_subscribers s
       set next_sync_at = null,
           sync_attempts = v.sync_attempts + 1,
           last_sync_error = p_error_code,
           lease_token = null,
           lease_expires_at = null
     where s.id = p_id;
    return 'rejected';
  end if;

  v_delay := case v.sync_attempts
               when 0 then interval '5 minutes'
               when 1 then interval '30 minutes'
               when 2 then interval '2 hours'
               when 3 then interval '6 hours'
               else interval '24 hours'
             end;
  if p_retry_after_seconds is not null
     and make_interval(secs => least(greatest(p_retry_after_seconds, 0), 604800)) > v_delay then
    v_delay := make_interval(secs => least(greatest(p_retry_after_seconds, 0), 604800));
  end if;
  update private.newsletter_subscribers s
     set sync_attempts = v.sync_attempts + 1,
         next_sync_at = now() + v_delay,
         last_sync_error = p_error_code,
         lease_token = null,
         lease_expires_at = null
   where s.id = p_id;
  return 'retry';
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------

-- Deletes footer confirmation links never confirmed once they expire (the
-- per-address cap counts the last 24 hours; a link lasts 72), confirmed ones
-- 7 days after they expire, and unsubscribed subscribers, with their consent
-- rows, 2 years after they unsubscribed, once the provider has that
-- unsubscribe (in sync, no lease). Idempotent. Called by GET
-- /api/cron/newsletter before each sync.
create function private.purge_newsletter_data(out confirmations_deleted integer, out subscribers_deleted integer)
language plpgsql
set search_path = ''
as $$
begin
  delete from private.newsletter_confirmations c
   where c.expires_at <= now()
     and (c.used_at is null or c.expires_at < now() - interval '7 days');
  get diagnostics confirmations_deleted = row_count;

  delete from private.newsletter_subscribers s
   where s.status = 'unsubscribed'
     and s.status_changed_at < now() - interval '2 years'
     and s.synced_version = s.version
     and s.lease_token is null;
  get diagnostics subscribers_deleted = row_count;
end;
$$;

revoke all on function private.newsletter_consents_append_only() from public, anon, authenticated;
revoke all on function private.set_newsletter_subscription(text, uuid, boolean, text, text, text, timestamptz, boolean)
  from public, anon, authenticated;
revoke all on function private.request_newsletter_confirmation(text, text, text, text, interval) from public, anon, authenticated;
revoke all on function private.confirm_newsletter_subscription(text) from public, anon, authenticated;
revoke all on function private.claim_newsletter_syncs(integer, uuid) from public, anon, authenticated;
revoke all on function private.finish_newsletter_sync(uuid, uuid, integer, text, text, integer, boolean, boolean, boolean) from public, anon, authenticated;
revoke all on function private.purge_newsletter_data() from public, anon, authenticated;
