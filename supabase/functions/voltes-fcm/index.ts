import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendFcm } from "../_shared/fcm.ts";
const PROJECT_URL = Deno.env.get("SUPABASE_URL") || "";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
if (!PROJECT_URL || !KEY) throw new Error("Missing Supabase runtime credentials");
const db = createClient(PROJECT_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-predictions-dispatch-secret, x-douleia-cron-secret, x-admin-backup-cron", "Cache-Control": "no-store", "Vary": "Origin"
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const fail = (error: string, status = 400) => json({ ok: false, error }, status);
async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map(x => x.toString(16).padStart(2, "0")).join("");
}
async function verifiedAdmin(token: unknown): Promise<boolean> {
  const pin = Deno.env.get("ADMIN_PIN") || "";
  if (!pin || typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return false;
  const hash = await sha256(token);
  const { data, error } = await db.from("voltes_admin_sessions").select("pin_version").eq("token_hash", hash).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  return Boolean(data && data.pin_version === await sha256(KEY + ":" + pin));
}
function validDevice(id: unknown, token: unknown) {
  return typeof id === "string" && UUID.test(id) && typeof token === "string" && /^[A-Za-z0-9_-]{40,100}$/.test(token);
}
async function authorised(id: string, token: string) {
  const { data, error } = await db.from("voltes_fcm_devices").select("*").eq("device_id", id).maybeSingle();
  if (error) throw error;
  if (!data || data.token_hash !== await sha256(token)) return null;
  return data;
}

async function predictionsAccount(session: unknown): Promise<string | null> {
  if (typeof session !== "string" || !/^[0-9a-f]{64}$/i.test(session)) return null;
  const hash = await sha256(session);
  const { data: row, error } = await db.from("predictions_sessions")
    .select("account_id").eq("token_hash", hash).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const { data: account, error: accountError } = await db.from("predictions_accounts")
    .select("status").eq("id", row.account_id).maybeSingle();
  if (accountError) throw accountError;
  return account?.status === "approved" ? row.account_id : null;
}

async function predictionsAdminAccount(session: unknown): Promise<string | null> {
  if (typeof session !== "string" || !/^[0-9a-f]{64}$/i.test(session)) return null;
  const hash = await sha256(session);
  const { data: row, error } = await db.from("predictions_sessions")
    .select("account_id").eq("token_hash", hash).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const { data: account, error: accountError } = await db.from("predictions_accounts")
    .select("status,is_admin").eq("id", row.account_id).maybeSingle();
  if (accountError) throw accountError;
  return account?.status === "approved" && account?.is_admin ? row.account_id : null;
}

async function sendAdminFcm(body: string, tag: string, deliveryKey: string, kind: "backup" | "health") {
  const { data: devices, error } = await db.from("voltes_fcm_devices")
    .select("device_id,fcm_token,predictions_account_id,admin_backup_disabled_kinds").eq("admin_backup_enabled", true).eq("enabled", true);
  if (error) throw error;
  const accountIds = [...new Set((devices || []).map((device: any) => device.predictions_account_id).filter(Boolean))];
  if (!accountIds.length) return { sent: 0, failed: 0, skipped: 0 };
  const { data: accounts, error: accountError } = await db.from("predictions_accounts")
    .select("id,status,is_admin").in("id", accountIds);
  if (accountError) throw accountError;
  const approvedAdmins = new Set((accounts || []).filter((account: any) => account.status === "approved" && account.is_admin === true).map((account: any) => account.id));
  const { data: sessions, error: sessionError } = await db.from("predictions_sessions")
    .select("account_id").in("account_id", accountIds).gt("expires_at", new Date().toISOString());
  if (sessionError) throw sessionError;
  const activeAccounts = new Set((sessions || []).map((session: any) => session.account_id));
  const eligibleDevices = (devices || []).filter((device: any) => approvedAdmins.has(device.predictions_account_id) && activeAccounts.has(device.predictions_account_id) && !(device.admin_backup_disabled_kinds || []).includes(kind));
  let sent = 0, failed = 0, skipped = 0;
  for (const device of eligibleDevices) {
    const claim = await db.from("voltes_fcm_module_deliveries")
      .insert({ module: "admin", delivery_key: deliveryKey, device_id: device.device_id });
    if (claim.error?.code === "23505") { skipped++; continue; }
    if (claim.error) throw claim.error;
    try {
      const result = await sendFcm(device.fcm_token, {
        module: "admin", title: "Διαχείριση συστήματος", body, tag,
        url: "https://seemsfunny21.github.io/admin/"
      });
      if (result.ok) sent++;
      else {
        failed++;
        await db.from("voltes_fcm_module_deliveries")
          .delete().eq("module", "admin").eq("delivery_key", deliveryKey).eq("device_id", device.device_id);
        if (result.body.includes("UNREGISTERED") || result.body.includes("NOT_FOUND"))
          await db.from("voltes_fcm_devices").update({ enabled: false, updated_at: new Date().toISOString() }).eq("device_id", device.device_id);
      }
    } catch (error) {
      failed++;
      await db.from("voltes_fcm_module_deliveries")
        .delete().eq("module", "admin").eq("delivery_key", deliveryKey).eq("device_id", device.device_id);
      console.error("Native Admin backup FCM failed", String(error).slice(0, 250));
    }
  }
  return { sent, failed, skipped };
}

async function verifyModuleCron(secret: string): Promise<boolean> {
  if (!secret || secret.length < 32 || secret.length > 200) return false;
  try {
    const response = await fetch("https://oikcdjnxkmgrpyedxera.supabase.co/functions/v1/douleia-push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Douleia-Cron-Secret": secret },
      body: JSON.stringify({ action: "verifyNativeDispatch" }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return false;
    const result = await response.json();
    return result?.ok === true;
  } catch {
    return false;
  }
}

async function sendModuleFcm(module: "douleia" | "apothiki", deliveryKey: string, title: string, body: string) {
  const flag = module === "douleia" ? "dromologia_enabled" : "apothiki_enabled";
  const { data: devices, error } = await db.from("voltes_fcm_devices")
    .select("device_id,fcm_token,predictions_account_id").eq(flag, true).eq("enabled", true);
  if (error) throw error;
  const accountIds = [...new Set((devices || []).map((device: any) => device.predictions_account_id).filter(Boolean))];
  if (!accountIds.length) return { sent: 0, failed: 0, skipped: 0 };
  const { data: accounts, error: accountError } = await db.from("predictions_accounts")
    .select("id,status").in("id", accountIds);
  if (accountError) throw accountError;
  const approvedAccounts = new Set((accounts || []).filter((account: any) => account.status === "approved").map((account: any) => account.id));
  const { data: sessions, error: sessionError } = await db.from("predictions_sessions")
    .select("account_id").in("account_id", accountIds).gt("expires_at", new Date().toISOString());
  if (sessionError) throw sessionError;
  const activeAccounts = new Set((sessions || []).map((session: any) => session.account_id));
  const eligibleDevices = (devices || []).filter((device: any) => approvedAccounts.has(device.predictions_account_id) && activeAccounts.has(device.predictions_account_id));
  let sent = 0, failed = 0, skipped = 0;
  for (const device of eligibleDevices) {
    const claim = await db.from("voltes_fcm_module_deliveries")
      .insert({ module, delivery_key: deliveryKey, device_id: device.device_id });
    if (claim.error?.code === "23505") { skipped++; continue; }
    if (claim.error) throw claim.error;
    try {
      const result = await sendFcm(device.fcm_token, {
        module, title, body, tag: module + "-" + deliveryKey,
        url: module === "douleia" ? "https://seemsfunny21.github.io/douleia/" : "https://seemsfunny21.github.io/Apothiki/"
      });
      if (result.ok) sent++;
      else {
        failed++;
        await db.from("voltes_fcm_module_deliveries")
          .delete().eq("module", module).eq("delivery_key", deliveryKey).eq("device_id", device.device_id);
        if (result.body.includes("UNREGISTERED") || result.body.includes("NOT_FOUND"))
          await db.from("voltes_fcm_devices").update({ enabled: false, updated_at: new Date().toISOString() }).eq("device_id", device.device_id);
      }
    } catch (error) {
      failed++;
      await db.from("voltes_fcm_module_deliveries")
        .delete().eq("module", module).eq("delivery_key", deliveryKey).eq("device_id", device.device_id);
      console.error("Native module FCM send failed", String(error).slice(0, 250));
    }
  }
  return { sent, failed, skipped };
}

async function sendPredictions(accountId: string, title: string, body: string, kind: string) {
  const { data: activeSessions, error: sessionError } = await db.from("predictions_sessions")
    .select("account_id").eq("account_id", accountId).gt("expires_at", new Date().toISOString()).limit(1);
  if (sessionError) throw sessionError;
  if (!activeSessions?.length) return { sent: 0, failed: 0, skipped: 0 };
  const { data: devices, error } = await db.from("voltes_fcm_devices")
    .select("device_id,fcm_token")
    .eq("predictions_account_id", accountId)
    .eq("predictions_enabled", true)
    .eq("enabled", true);
  if (error) throw error;
  let sent = 0, failed = 0;
  for (const device of devices || []) {
    const result = await sendFcm(device.fcm_token, {
      module: "predictions", kind, title, body,
      tag: "predictions-" + kind,
      url: "https://seemsfunny21.github.io/predictions/"
    });
    if (result.ok) sent++;
    else {
      failed++;
      if (result.body.includes("UNREGISTERED") || result.body.includes("NOT_FOUND"))
        await db.from("voltes_fcm_devices").update({ enabled: false, updated_at: new Date().toISOString() }).eq("device_id", device.device_id);
    }
  }
  return { sent, failed };
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return fail("Method not allowed", 405);
  try {
    const raw = await req.text();
    if (raw.length > 12000) return fail("Request too large", 413);
    let p: Record<string, unknown>;
    try { p = JSON.parse(raw); } catch { return fail("Invalid JSON"); }
    if (!p || typeof p !== "object") return fail("Invalid request");
    if (p.action === "sendDromologia" || p.action === "sendApothiki") {
      const dispatchSecret = req.headers.get("x-douleia-cron-secret") || "";
      if (!await verifyModuleCron(dispatchSecret)) return fail("Forbidden", 403);
      const module = p.action === "sendDromologia" ? "douleia" : "apothiki";
      if (typeof p.deliveryKey !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(p.deliveryKey) ||
          typeof p.title !== "string" || p.title.length < 1 || p.title.length > 120 ||
          typeof p.body !== "string" || p.body.length < 1 || p.body.length > 500) return fail("Invalid notification payload");
      const result = await sendModuleFcm(module, p.deliveryKey, p.title, p.body);
      return json({ ok: true, module, ...result });
    }
    if (p.action === "sendPredictions") {
      const dispatchSecret = req.headers.get("x-predictions-dispatch-secret") || "";
      if (!/^[0-9a-f]{64}$/i.test(dispatchSecret)) return fail("Forbidden", 403);
      const { data: allowed, error: authError } = await db.rpc("predictions_cron_authorized", { p_secret: dispatchSecret });
      if (authError || !allowed) return fail("Forbidden", 403);
      if (typeof p.accountId !== "string" || !UUID.test(p.accountId) ||
          typeof p.title !== "string" || p.title.length < 1 || p.title.length > 120 ||
          typeof p.body !== "string" || p.body.length < 1 || p.body.length > 500 ||
          typeof p.kind !== "string" || !/^[a-z0-9_-]{1,40}$/.test(p.kind)) return fail("Invalid notification payload");
      const result = await sendPredictions(p.accountId, p.title, p.body, p.kind);
      return json({ ok: true, ...result });
    }
    if (p.action === "sendAdminBackup") {
      const cronSecret = req.headers.get("x-admin-backup-cron") || "";
      const { data: config, error: configError } = await db.from("reminder_push_secrets").select("value").eq("name", "admin-backup-cron").maybeSingle();
      if (configError) throw configError;
      if (!config?.value?.token || cronSecret !== config.value.token) return fail("Forbidden", 403);
      const kind = p.kind;
      if (typeof p.body !== "string" || p.body.length < 1 || p.body.length > 500 ||
          typeof p.tag !== "string" || !/^[a-z0-9_-]{1,60}$/.test(p.tag) ||
          typeof p.deliveryKey !== "string" || !/^[A-Za-z0-9:_-]{1,160}$/.test(p.deliveryKey) ||
          (kind !== "backup" && kind !== "health")) return fail("Invalid notification payload");
      const result = await sendAdminFcm(p.body, p.tag, p.deliveryKey, kind);
      return json({ ok: true, ...result });
    }
    if (!validDevice(p.deviceId, p.token)) return fail("Invalid device credentials");
    const id = p.deviceId as string, token = p.token as string;
    if (p.action === "register") {
      if (typeof p.fcmToken !== "string" || p.fcmToken.length < 20 || p.fcmToken.length > 4096) return fail("Invalid FCM token");
      const existing = await authorised(id, token);
      if (!existing) {
        const { data: present, error: lookupError } = await db.from("voltes_fcm_devices").select("device_id").eq("device_id", id).maybeSingle();
        if (lookupError) throw lookupError;
        if (present) return fail("Device credentials rejected", 403);
        const { count, error: countError } = await db.from("voltes_fcm_devices").select("*", { count: "exact", head: true }).eq("enabled", true);
        if (countError) throw countError;
        if ((count || 0) >= 180) return fail("Subscription limit reached", 429);
      }
      const patch: Record<string, unknown> = {
        device_id: id, token_hash: await sha256(token), fcm_token: p.fcmToken, enabled: true, updated_at: new Date().toISOString()
      };
      if (p.predictionsSession !== undefined) {
        const accountId = await predictionsAccount(p.predictionsSession);
        if (!accountId) return fail("Η σύνδεση Προβλέψεων δεν είναι ενεργή.", 403);
        patch.predictions_account_id = accountId;
        patch.predictions_enabled = true;
      }
      const { error } = await db.from("voltes_fcm_devices").upsert(patch, { onConflict: "device_id" });
      if (error) throw error;
      return json({ ok: true, enabled: true });
    }
    const device = await authorised(id, token);
    if (!device) return fail("Device credentials rejected", 403);
    if (p.action === "status") {
      return json({ ok: true, enabled: Boolean(device.enabled), voltesEnabled: Boolean(device.voltes_enabled), adminKeepaliveAlerts: Boolean(device.admin_keepalive_alerts), predictionsEnabled: Boolean(device.predictions_enabled), adminBackupEnabled: Boolean(device.admin_backup_enabled), adminBackupDisabledKinds: device.admin_backup_disabled_kinds || [], dromologiaEnabled: Boolean(device.dromologia_enabled), apothikiEnabled: Boolean(device.apothiki_enabled) });
    }
    if (p.action === "disable") {
      const { error } = await db.from("voltes_fcm_devices").update({ enabled: false, voltes_enabled: false, predictions_enabled: false, admin_backup_enabled: false, admin_keepalive_alerts: false, dromologia_enabled: false, apothiki_enabled: false, updated_at: new Date().toISOString() }).eq("device_id", id);
      if (error) throw error;
      return json({ ok: true, enabled: false });
    }
    if (p.action === "voltesEnabled") {
      if (typeof p.enabled !== "boolean") return fail("Invalid state");
      if (p.enabled && !device.enabled) return fail("Ενεργοποίησε πρώτα τη συσκευή FCM.", 403);
      const { error } = await db.from("voltes_fcm_devices")
        .update({ voltes_enabled: p.enabled, updated_at: new Date().toISOString() }).eq("device_id", id);
      if (error) throw error;
      return json({ ok: true, voltesEnabled: p.enabled });
    }
    if (p.action === "voltesTest") {
      if (!device.enabled || !device.voltes_enabled) return fail("Οι ειδοποιήσεις Ποδηλασίας δεν είναι ενεργές.", 403);
      const result = await sendFcm(device.fcm_token, {
        module: "voltes", title: "Ποδηλασία", body: "Οι native ειδοποιήσεις βόλτας και καιρού λειτουργούν.",
        tag: "voltes-native-push-test", url: "https://seemsfunny21.github.io/voltes/"
      });
      if (!result.ok) return fail("Η δοκιμή ειδοποίησης απέτυχε.", 502);
      return json({ ok: true, sent: true });
    }
    if (p.action === "predictionsEnabled") {
      if (typeof p.enabled !== "boolean") return fail("Invalid state");
      if (p.enabled) {
        const accountId = await predictionsAccount(p.predictionsSession);
        if (!accountId) return fail("Η σύνδεση Προβλέψεων δεν είναι ενεργή.", 403);
        const { error } = await db.from("voltes_fcm_devices").update({
          predictions_account_id: accountId, predictions_enabled: true, updated_at: new Date().toISOString()
        }).eq("device_id", id);
        if (error) throw error;
        return json({ ok: true, predictionsEnabled: true });
      }
      const { error } = await db.from("voltes_fcm_devices").update({ predictions_enabled: false, updated_at: new Date().toISOString() }).eq("device_id", id);
      if (error) throw error;
      return json({ ok: true, predictionsEnabled: false });
    }
    if (p.action === "dromologiaEnabled" || p.action === "apothikiEnabled") {
      if (typeof p.enabled !== "boolean") return fail("Invalid state");
      const column = p.action === "dromologiaEnabled" ? "dromologia_enabled" : "apothiki_enabled";
      if (p.enabled) {
        const accountId = await predictionsAccount(p.predictionsSession);
        if (!accountId) return fail("Χρειάζεται ενεργή εγκεκριμένη σύνδεση εργασίας.", 403);
        const { error } = await db.from("voltes_fcm_devices").update({
          predictions_account_id: accountId, [column]: true, updated_at: new Date().toISOString()
        }).eq("device_id", id);
        if (error) throw error;
      } else {
        const { error } = await db.from("voltes_fcm_devices").update({
          [column]: false, updated_at: new Date().toISOString()
        }).eq("device_id", id);
        if (error) throw error;
      }
      return json({ ok: true, [p.action === "dromologiaEnabled" ? "dromologiaEnabled" : "apothikiEnabled"]: p.enabled });
    }
    if (p.action === "dromologiaTest" || p.action === "apothikiTest") {
      const isDromologia = p.action === "dromologiaTest";
      const active = isDromologia ? device.dromologia_enabled : device.apothiki_enabled;
      if (!device.enabled || !active) return fail("Οι ειδοποιήσεις της ενότητας δεν είναι ενεργές.", 403);
      const module = isDromologia ? "douleia" : "apothiki";
      const result = await sendFcm(device.fcm_token, {
        module, title: isDromologia ? "Δρομολόγια" : "Αποθήκη",
        body: "Οι native ειδοποιήσεις λειτουργούν.",
        tag: module + "-native-push-test",
        url: isDromologia ? "https://seemsfunny21.github.io/douleia/" : "https://seemsfunny21.github.io/Apothiki/"
      });
      if (!result.ok) return fail("Η δοκιμή ειδοποίησης απέτυχε.", 502);
      return json({ ok: true, sent: true });
    }
    if (p.action === "adminBackupEnabled") {
      if (typeof p.enabled !== "boolean") return fail("Invalid state");
      if (p.enabled) {
        const accountId = await predictionsAdminAccount(p.predictionsSession);
        if (!accountId) return fail("Απαιτείται εγκεκριμένος λογαριασμός Admin.", 403);
        const { error } = await db.from("voltes_fcm_devices").update({
          predictions_account_id: accountId, admin_backup_enabled: true, updated_at: new Date().toISOString()
        }).eq("device_id", id);
        if (error) throw error;
        return json({ ok: true, adminBackupEnabled: true });
      }
      const { error } = await db.from("voltes_fcm_devices").update({ admin_backup_enabled: false, updated_at: new Date().toISOString() }).eq("device_id", id);
      if (error) throw error;
      return json({ ok: true, adminBackupEnabled: false });
    }
    if (p.action === "adminBackupPreferences") {
      if (!device.enabled || !device.admin_backup_enabled) return fail("Οι ειδοποιήσεις Admin δεν είναι ενεργές.", 403);
      const disabled = Array.isArray(p.disabled) ? p.disabled : [];
      if (disabled.length > 2 || disabled.some((kind: unknown) => typeof kind !== "string" || !["backup", "health"].includes(kind))) return fail("Invalid notification preferences");
      const { error } = await db.from("voltes_fcm_devices").update({
        admin_backup_disabled_kinds: [...new Set(disabled)], updated_at: new Date().toISOString()
      }).eq("device_id", id);
      if (error) throw error;
      return json({ ok: true, adminBackupDisabledKinds: [...new Set(disabled)] });
    }
    if (p.action === "adminBackupTest") {
      if (!device.enabled || !device.admin_backup_enabled) return fail("Οι ειδοποιήσεις Admin δεν είναι ενεργές.", 403);
      const result = await sendFcm(device.fcm_token, {
        module: "admin", title: "Διαχείριση συστήματος",
        body: "Οι native ειδοποιήσεις Admin λειτουργούν.",
        tag: "admin-native-push-test", url: "https://seemsfunny21.github.io/admin/"
      });
      if (!result.ok) return fail("Η δοκιμή ειδοποίησης Admin απέτυχε.", 502);
      return json({ ok: true, sent: true });
    }
    if (p.action === "test") {
      if (!device.enabled) return fail("Notifications disabled", 403);
      if (device.last_test_at && Date.now() - new Date(device.last_test_at).getTime() < 45000)
        return fail("Περίμενε λίγο πριν από νέα δοκιμή.", 429);
      const { error } = await db.from("voltes_fcm_devices").update({ last_test_at: new Date().toISOString() }).eq("device_id", id);
      if (error) throw error;
      const result = await sendFcm(device.fcm_token, {
        title: "🚴 Ποδηλασία στα Ιωάννινα",
        body: "Οι ειδοποιήσεις της Android εφαρμογής είναι ενεργές.",
        tag: "voltes-native-push-test",
        url: "https://seemsfunny21.github.io/voltes/"
      });
      if (!result.ok) {
        if (result.body.includes("UNREGISTERED") || result.body.includes("NOT_FOUND"))
          await db.from("voltes_fcm_devices").update({ enabled: false }).eq("device_id", id);
        return fail("Η αποστολή δοκιμής απέτυχε.", 502);
      }
      return json({ ok: true, sent: true });
    }
    if (p.action === "predictionsTest") {
      if (!device.enabled || !device.predictions_enabled) return fail("Οι ειδοποιήσεις Προβλέψεων δεν είναι ενεργές.", 403);
      const result = await sendFcm(device.fcm_token, {
        module: "predictions",
        title: "Προβλέψεις",
        body: "Οι ειδοποιήσεις της ενότητας Προβλέψεις λειτουργούν.",
        tag: "predictions-native-push-test",
        url: "https://seemsfunny21.github.io/predictions/"
      });
      if (!result.ok) {
        if (result.body.includes("UNREGISTERED") || result.body.includes("NOT_FOUND"))
          await db.from("voltes_fcm_devices").update({ enabled: false }).eq("device_id", id);
        return fail("Η δοκιμή ειδοποίησης Προβλέψεων απέτυχε.", 502);
      }
      return json({ ok: true, sent: true });
    }
    if (p.action === "adminAlerts") {
      if (typeof p.enabled !== "boolean") return fail("Invalid state");
      if (p.enabled && !await verifiedAdmin(p.adminToken)) return fail("Admin session required", 403);
      if (p.enabled && !device.enabled) return fail("Enable notifications first", 409);
      const { error } = await db.from("voltes_fcm_devices").update({ admin_keepalive_alerts: p.enabled, updated_at: new Date().toISOString() }).eq("device_id", id);
      if (error) throw error;
      return json({ ok: true, enabled: p.enabled });
    }
    return fail("Unknown action", 404);
  } catch (error) {
    console.error("Voltes FCM registration", String(error));
    return fail("Temporary server error", 500);
  }
});
