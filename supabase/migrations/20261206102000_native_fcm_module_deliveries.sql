create table if not exists public.voltes_fcm_module_deliveries (
  module text not null check (module in ('douleia','apothiki')),
  delivery_key text not null,
  device_id uuid not null references public.voltes_fcm_devices(device_id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (module, delivery_key, device_id)
);

create index if not exists voltes_fcm_module_deliveries_sent_idx
  on public.voltes_fcm_module_deliveries (sent_at desc);
