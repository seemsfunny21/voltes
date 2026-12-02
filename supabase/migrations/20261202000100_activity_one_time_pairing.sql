create table if not exists public.voltes_activity_pair_codes (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  member_id uuid not null references public.voltes_riders(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists voltes_activity_pair_codes_expiry_idx
  on public.voltes_activity_pair_codes (expires_at);
alter table public.voltes_activity_pair_codes enable row level security;
revoke all on table public.voltes_activity_pair_codes from anon, authenticated;
grant all on table public.voltes_activity_pair_codes to service_role;
