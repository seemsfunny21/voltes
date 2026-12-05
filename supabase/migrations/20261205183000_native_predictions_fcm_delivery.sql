alter table public.voltes_fcm_devices
  add column if not exists predictions_account_id uuid
    references public.predictions_accounts(id) on delete set null,
  add column if not exists predictions_enabled boolean not null default false;

create index if not exists voltes_fcm_devices_predictions_account_idx
  on public.voltes_fcm_devices (predictions_account_id)
  where predictions_enabled = true and enabled = true;

alter table public.predictions_push_queue
  add column if not exists fcm_claimed_at timestamptz,
  add column if not exists fcm_sent_at timestamptz,
  add column if not exists fcm_attempts integer not null default 0;

create index if not exists predictions_push_queue_fcm_pending_idx
  on public.predictions_push_queue (expires_at, created_at)
  where fcm_sent_at is null;
