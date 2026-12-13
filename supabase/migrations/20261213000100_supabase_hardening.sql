-- Supabase hardening (user decisions 2026-12-13):
-- * Zelda tables defined in migrations with RLS and no public Data API access.
-- * Admin sessions expire after ~30 days.
-- * Per-member rate limits for Activity sync / Zelda pair-code creation.
-- Open registration and the 4-8 digit PIN policy are intentionally unchanged.
-- Apply this migration BEFORE deploying the updated Edge Functions.

begin;

-- Zelda read-only sessions (previously created outside migrations).
create table if not exists public.zelda_activity_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  member_id uuid not null references public.voltes_riders(id) on delete cascade,
  expires_at timestamptz not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.zelda_activity_sessions
  add column if not exists token_hash text,
  add column if not exists member_id uuid,
  add column if not exists expires_at timestamptz,
  add column if not exists last_used_at timestamptz,
  add column if not exists created_at timestamptz not null default now();
create unique index if not exists zelda_activity_sessions_token_hash_idx
  on public.zelda_activity_sessions (token_hash);
create index if not exists zelda_activity_sessions_member_expiry_idx
  on public.zelda_activity_sessions (member_id, expires_at);
alter table public.zelda_activity_sessions enable row level security;
revoke all on table public.zelda_activity_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.zelda_activity_sessions to service_role;

-- Zelda single-use pair codes (previously created outside migrations).
create table if not exists public.zelda_activity_pair_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  member_id uuid not null references public.voltes_riders(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.zelda_activity_pair_codes
  add column if not exists code_hash text,
  add column if not exists member_id uuid,
  add column if not exists expires_at timestamptz,
  add column if not exists consumed_at timestamptz,
  add column if not exists created_at timestamptz not null default now();
create unique index if not exists zelda_activity_pair_codes_code_hash_idx
  on public.zelda_activity_pair_codes (code_hash);
create index if not exists zelda_activity_pair_codes_member_expiry_idx
  on public.zelda_activity_pair_codes (member_id, expires_at);
alter table public.zelda_activity_pair_codes enable row level security;
revoke all on table public.zelda_activity_pair_codes from public, anon, authenticated;
grant select, insert, update, delete on table public.zelda_activity_pair_codes to service_role;

-- Admin sessions expire ~30 days after creation; existing sessions are
-- backfilled from their creation time so old logins do not live forever.
alter table public.voltes_admin_sessions
  add column if not exists expires_at timestamptz;
update public.voltes_admin_sessions
  set expires_at = coalesce(created_at, now()) + interval '30 days'
  where expires_at is null;
alter table public.voltes_admin_sessions
  alter column expires_at set default (now() + interval '30 days'),
  alter column expires_at set not null;
create index if not exists voltes_admin_sessions_expiry_idx
  on public.voltes_admin_sessions (expires_at);
alter table public.voltes_admin_sessions enable row level security;
revoke all on table public.voltes_admin_sessions from public, anon, authenticated;
grant select, insert, delete on table public.voltes_admin_sessions to service_role;

-- Fixed-window per-member rate limits (sync / pair-code creation).
create table if not exists public.voltes_activity_rate_limits (
  member_id uuid not null references public.voltes_riders(id) on delete cascade,
  action text not null check (action in ('sync', 'createZeldaPairCode')),
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (member_id, action, window_start)
);
alter table public.voltes_activity_rate_limits enable row level security;
revoke all on table public.voltes_activity_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.voltes_activity_rate_limits to service_role;

create or replace function public.voltes_activity_rate_limit(
  p_member uuid,
  p_action text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_window timestamptz;
  v_count integer;
begin
  if p_member is null or p_action not in ('sync', 'createZeldaPairCode')
     or p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds < 1 then
    return false;
  end if;
  v_window := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );
  delete from public.voltes_activity_rate_limits
    where window_start < now() - interval '1 day';
  insert into public.voltes_activity_rate_limits (member_id, action, window_start, request_count)
  values (p_member, p_action, v_window, 1)
  on conflict (member_id, action, window_start)
  do update set request_count = public.voltes_activity_rate_limits.request_count + 1
  returning request_count into v_count;
  return v_count <= p_limit;
end;
$$;
revoke all on function public.voltes_activity_rate_limit(uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.voltes_activity_rate_limit(uuid, text, integer, integer)
  to service_role;

commit;
