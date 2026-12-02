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
const tokenPattern = /^[0-9a-f]{64}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function authenticate(req: Request) {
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const memberId = await authenticate(req);
    if (!memberId) return reply({ error: "Η σύνδεση έληξε. Συνδέσου ξανά." }, 401);
    let body: any;
    try { body = await req.json(); } catch { return reply({ error: "Μη έγκυρο αίτημα." }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Μη έγκυρο αίτημα." }, 400);

    if (body.action === "sync") {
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