create table if not exists public.voltes_activity_links (
  member_id uuid primary key references public.voltes_riders(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  linked_at timestamptz not null default now()
);
create index if not exists voltes_activity_links_token_hash_idx
  on public.voltes_activity_links (token_hash);
alter table public.voltes_activity_links enable row level security;
revoke all on table public.voltes_activity_links from anon, authenticated;
grant all on table public.voltes_activity_links to service_role;
