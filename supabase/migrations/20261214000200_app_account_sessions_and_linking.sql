begin;

create table if not exists public.app_account_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  profile_id uuid not null references public.app_account_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '60 days'),
  last_used_at timestamptz
);
create index if not exists app_account_sessions_profile_expiry_idx
  on public.app_account_sessions(profile_id, expires_at);

create table if not exists public.app_account_login_attempts (
  login_key text primary key check (login_key ~ '^[0-9a-f]{64}$'),
  failures integer not null default 0 check (failures >= 0),
  window_start timestamptz not null default now(),
  blocked_until timestamptz
);

alter table public.app_account_sessions enable row level security;
alter table public.app_account_login_attempts enable row level security;
revoke all on public.app_account_sessions, public.app_account_login_attempts
  from public, anon, authenticated;
grant all on public.app_account_sessions, public.app_account_login_attempts
  to service_role;

create or replace function public.app_account_login_gate(p_key text, p_correct boolean)
returns boolean language plpgsql security invoker
set search_path = public, pg_temp as $$
declare item public.app_account_login_attempts%rowtype;
begin
  if p_key !~ '^[0-9a-f]{64}$' then return false; end if;
  insert into public.app_account_login_attempts(login_key)
    values(p_key) on conflict do nothing;
  select * into item from public.app_account_login_attempts
    where login_key=p_key for update;
  if item.blocked_until is not null and item.blocked_until>now() then return false; end if;
  if p_correct then
    delete from public.app_account_login_attempts where login_key=p_key;
    return true;
  end if;
  if item.window_start < now()-interval '15 minutes' then
    update public.app_account_login_attempts
      set failures=1, window_start=now(), blocked_until=null
      where login_key=p_key;
  else
    update public.app_account_login_attempts
      set failures=item.failures+1,
          blocked_until=case when item.failures+1>=7 then now()+interval '15 minutes' else null end
      where login_key=p_key;
  end if;
  return false;
end;
$$;
revoke all on function public.app_account_login_gate(text,boolean)
  from public, anon, authenticated;
grant execute on function public.app_account_login_gate(text,boolean) to service_role;

create or replace function public.app_create_profile_with_links(
  p_username text,
  p_normalized_username text,
  p_password_hash text,
  p_salt text,
  p_iterations integer,
  p_first_name text default null,
  p_last_name text default null,
  p_zelda_player_id uuid default null,
  p_voltes_member_id uuid default null
) returns uuid language plpgsql security invoker
set search_path = public, pg_temp as $$
declare new_profile_id uuid;
begin
  if p_username is null or char_length(p_username) not between 3 and 32
     or p_normalized_username is null or p_normalized_username <> lower(btrim(p_username))
     or p_password_hash !~ '^[0-9a-f]{64}$'
     or p_salt !~ '^[0-9a-f]{32}$'
     or p_iterations not between 100000 and 600000
     or (p_zelda_player_id is null and p_voltes_member_id is null) then
    raise exception 'invalid account profile' using errcode='22023';
  end if;
  insert into public.app_account_profiles(username, normalized_username, first_name, last_name)
    values (btrim(p_username), p_normalized_username, nullif(btrim(p_first_name),''), nullif(btrim(p_last_name),''))
    returning id into new_profile_id;
  insert into public.app_account_credentials(profile_id,password_hash,salt,iterations)
    values(new_profile_id,p_password_hash,p_salt,p_iterations);
  if p_zelda_player_id is not null then
    if not exists(select 1 from public.zelda_players where id=p_zelda_player_id and active=true) then
      raise exception 'Zelda account not found' using errcode='22023';
    end if;
    insert into public.app_account_links(profile_id,provider,external_user_id)
      values(new_profile_id,'zelda',p_zelda_player_id);
  end if;
  if p_voltes_member_id is not null then
    if not exists(select 1 from public.voltes_riders where id=p_voltes_member_id and member=true) then
      raise exception 'Voltes account not found' using errcode='22023';
    end if;
    insert into public.app_account_links(profile_id,provider,external_user_id)
      values(new_profile_id,'voltes',p_voltes_member_id);
  end if;
  return new_profile_id;
end;
$$;
revoke all on function public.app_create_profile_with_links(text,text,text,text,integer,text,text,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.app_create_profile_with_links(text,text,text,text,integer,text,text,uuid,uuid)
  to service_role;

commit;