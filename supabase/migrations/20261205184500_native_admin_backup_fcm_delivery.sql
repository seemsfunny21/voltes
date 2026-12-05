alter table public.voltes_fcm_devices
  add column if not exists admin_backup_enabled boolean not null default false;

create index if not exists voltes_fcm_devices_admin_backup_idx
  on public.voltes_fcm_devices (device_id)
  where admin_backup_enabled = true and enabled = true;
