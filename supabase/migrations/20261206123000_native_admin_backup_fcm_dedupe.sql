alter table public.voltes_fcm_module_deliveries
  drop constraint if exists voltes_fcm_module_deliveries_module_check;
alter table public.voltes_fcm_module_deliveries
  add constraint voltes_fcm_module_deliveries_module_check
  check (module in ('douleia','apothiki','admin'));
