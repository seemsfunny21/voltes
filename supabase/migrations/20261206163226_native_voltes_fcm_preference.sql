alter table public.voltes_fcm_devices
  add column if not exists voltes_enabled boolean not null default true;

comment on column public.voltes_fcm_devices.voltes_enabled is
  'Independent opt-in for native Voltes new-ride and weather notifications; does not affect other application modules.';
