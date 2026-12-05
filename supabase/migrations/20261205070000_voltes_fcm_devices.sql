create table if not exists public.voltes_fcm_devices (
  device_id uuid primary key,
  token_hash text not null,
  fcm_token text not null,
  enabled boolean not null default true,
  admin_keepalive_alerts boolean not null default false,
  last_test_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists voltes_fcm_devices_enabled_idx on public.voltes_fcm_devices (enabled) where enabled = true;
alter table public.voltes_fcm_devices enable row level security;
revoke all on public.voltes_fcm_devices from anon, authenticated;
grant all on public.voltes_fcm_devices to service_role;
