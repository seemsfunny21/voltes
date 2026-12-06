alter table public.voltes_fcm_devices
  add column if not exists admin_backup_disabled_kinds text[] not null default '{}';

alter table public.voltes_fcm_devices
  drop constraint if exists voltes_fcm_devices_admin_backup_disabled_kinds_check;
alter table public.voltes_fcm_devices
  add constraint voltes_fcm_devices_admin_backup_disabled_kinds_check
  check (admin_backup_disabled_kinds <@ array['backup','health']::text[]);
