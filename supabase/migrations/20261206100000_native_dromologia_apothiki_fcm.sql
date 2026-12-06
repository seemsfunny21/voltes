alter table public.voltes_fcm_devices
  add column if not exists dromologia_enabled boolean not null default false,
  add column if not exists apothiki_enabled boolean not null default false;

create index if not exists voltes_fcm_devices_dromologia_idx
  on public.voltes_fcm_devices (device_id)
  where dromologia_enabled = true and enabled = true;

create index if not exists voltes_fcm_devices_apothiki_idx
  on public.voltes_fcm_devices (device_id)
  where apothiki_enabled = true and enabled = true;
