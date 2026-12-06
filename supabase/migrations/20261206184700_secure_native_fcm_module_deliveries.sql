-- Keep native FCM delivery deduplication private to the Edge Function service role.
-- The Edge Function inserts delivery claims and deletes failed claims using
-- module/delivery_key/device_id filters. DELETE therefore needs SELECT on
-- those filter columns, but no role needs broad table reads.
ALTER TABLE public.voltes_fcm_module_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.voltes_fcm_module_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, DELETE ON TABLE public.voltes_fcm_module_deliveries TO service_role;
GRANT SELECT (module, delivery_key, device_id) ON TABLE public.voltes_fcm_module_deliveries TO service_role;
