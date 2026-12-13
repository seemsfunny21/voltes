import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const tokenPattern = /^[0-9a-f]{64}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function authenticateMember(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tokenPattern.test(token)) return null;
  const { data: session, error } = await db.from("voltes_member_sessions")
    .select("member_id").eq("token_hash", await sha256(token))
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  if (!session) return null;
  const { data: member, error: memberError } = await db.from("voltes_riders")
    .select("id").eq("id", session.member_id).eq("member", true).maybeSingle();
  if (memberError) throw memberError;
  return member?.id || null;
}

async function authenticateZelda(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tokenPattern.test(token)) return null;
  const { data: session, error } = await db.from("zelda_activity_sessions")
    .select("member_id").eq("token_hash", await sha256(token))
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  if (!session) return null;
  const { data: member, error: memberError } = await db.from("voltes_riders")
    .select("id").eq("id", session.member_id).eq("member", true).maybeSingle();
  if (memberError) throw memberError;
  if (!member) return null;
  await db.from("zelda_activity_sessions").update({ last_used_at: new Date().toISOString() })
    .eq("token_hash", await sha256(token));
  return member.id;
}

async function withinRateLimit(memberId: string, action: string, limit: number) {
  const { data, error } = await db.rpc("voltes_activity_rate_limit", {
    p_member: memberId, p_action: action, p_limit: limit, p_window_seconds: 3600
  });
  if (error) throw error;
  return data === true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    let body: any;
    try { body = await req.json(); } catch { return reply({ error: "Μη έγκυρο αίτημα." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Μη έγκυρο αίτημα." }, 400);

    // Zelda exchanges a short-lived, single-use code for a read-only, long-lived token.
    if (body.action === "exchangeZeldaPairCode") {
      const code = String(body.pairCode || "");
      if (!tokenPattern.test(code)) return reply({ error: "Ο σύνδεσμος σύνδεσης Zelda δεν είναι έγκυρος." }, 400);
      const now = new Date().toISOString();
      const { data: pair, error: pairError } = await db.from("zelda_activity_pair_codes")
        .update({ consumed_at: now }).eq("code_hash", await sha256(code))
        .is("consumed_at", null).gt("expires_at", now).select("member_id").maybeSingle();
      if (pairError) throw pairError;
      if (!pair) return reply({ error: "Ο σύνδεσμος σύνδεσης έληξε ή έχει ήδη χρησιμοποιηθεί. Δημιούργησε νέο από το Activity." }, 401);
      await db.from("zelda_activity_sessions").delete().eq("member_id", pair.member_id);
      const token = randomToken();
      const expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();
      const { error: insertError } = await db.from("zelda_activity_sessions").insert({
        token_hash: await sha256(token), member_id: pair.member_id, expires_at: expiresAt
      });
      if (insertError) throw insertError;
      return reply({ ok: true, zeldaToken: token, expiresAt });
    }

    // Zelda can only read the daily step aggregates; it cannot write or alter Voltes data.
    if (body.action === "zeldaSteps") {
      const memberId = await authenticateZelda(req);
      if (!memberId) return reply({ error: "Η σύνδεση Zelda έληξε. Κάνε ξανά σύνδεση από το Activity." }, 401);
      const { data, error } = await db.from("voltes_activity_daily_steps")
        .select("activity_date,steps,synced_at").eq("member_id", memberId)
        .order("activity_date", { ascending: false }).limit(60);
      if (error) throw error;
      return reply({ ok: true, days: data || [] });
    }

    const memberId = await authenticateMember(req);
    if (!memberId) return reply({ error: "Η σύνδεση έληξε. Συνδέσου ξανά." }, 401);

    if (body.action === "revokeZelda") {
      const { error } = await db.from("zelda_activity_sessions").delete().eq("member_id", memberId);
      if (error) throw error;
      return reply({ ok: true, revoked: true });
    }

    if (body.action === "createZeldaPairCode") {
      if (!await withinRateLimit(memberId, "createZeldaPairCode", 10)) {
        return reply({ error: "Πολλές προσπάθειες σύνδεσης. Δοκίμασε ξανά αργότερα." }, 429);
      }
      const code = randomToken();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const { error } = await db.from("zelda_activity_pair_codes").insert({
        code_hash: await sha256(code), member_id: memberId, expires_at: expiresAt
      });
      if (error) throw error;
      return reply({ ok: true, pairCode: code, expiresAt });
    }

    if (body.action === "sync") {
      if (!await withinRateLimit(memberId, "sync", 60)) {
        return reply({ error: "Πολλοί συγχρονισμοί. Δοκίμασε ξανά αργότερα." }, 429);
      }
      if (!Array.isArray(body.days) || body.days.length < 1 || body.days.length > 60) {
        return reply({ error: "Απαιτούνται 1–60 ημερήσια σύνολα." }, 400);
      }
      const unique = new Map<string, number>();
      for (const row of body.days) {
        if (!row || typeof row !== "object" || !datePattern.test(row.date) ||
            !Number.isInteger(row.steps) || row.steps < 0 || row.steps > 100000) {
          return reply({ error: "Μη έγκυρη ημερομηνία ή αριθμός βημάτων." }, 400);
        }
        const parsed = new Date(row.date + "T12:00:00Z");
        if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== row.date) {
          return reply({ error: "Μη έγκυρη ημερομηνία." }, 400);
        }
        const dayOffset = (Date.now() - parsed.getTime()) / 86400000;
        if (dayOffset < -1 || dayOffset > 90) return reply({ error: "Η ημερομηνία είναι εκτός επιτρεπόμενου διαστήματος." }, 400);
        unique.set(row.date, row.steps);
      }
      const rows = [...unique.entries()].map(([activity_date, steps]) => ({
        member_id: memberId, activity_date, steps, source: "health_connect", synced_at: new Date().toISOString()
      }));
      const { error } = await db.from("voltes_activity_daily_steps")
        .upsert(rows, { onConflict: "member_id,activity_date" });
      if (error) throw error;
      const rewardResults = [];
      for (const row of rows) {
        const { data: credit, error: creditError } = await db.rpc("voltes_game_sync_steps", {
          p_member: memberId,
          p_day: row.activity_date,
          p_steps: unique.get(row.activity_date),
        });
        if (creditError) throw creditError;
        rewardResults.push({ date: row.activity_date, ...(credit || {}) });
      }
      return reply({ ok: true, saved: rows.length, rewards: rewardResults, mode: "replace_daily_aggregate" });
    }

    if (body.action === "status") {
      const { data, error } = await db.from("voltes_activity_daily_steps")
        .select("activity_date,steps,synced_at").eq("member_id", memberId)
        .order("activity_date", { ascending: false }).limit(14);
      if (error) throw error;
      return reply({ ok: true, days: data || [] });
    }
    return reply({ error: "Άγνωστη ενέργεια." }, 404);
  } catch (error) {
    console.error("activity-sync:", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Ο συγχρονισμός δεν είναι προσωρινά διαθέσιμος." }, 500);
  }
});